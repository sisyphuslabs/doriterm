import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type HttpFetch,
  MemoryInstallIdStore,
  MemoryTelemetryQueue,
  TelemetryClient,
  type TelemetryPreferences,
} from "@doriface/telemetry";
import { readSavedDesktopTelemetry, saveDesktopTelemetry } from "../src/main/telemetry.ts";
import { isAllowedExternal } from "../src/config/external.ts";
import { APP_ORIGIN } from "../src/config/origin.ts";
import { telemetryHandlers } from "../src/main/ipc-telemetry-handlers.ts";

describe("doriterm.com privacy and telemetry external link allowlist", () => {
  test("allows exact https://doriterm.com notice links and refuses subdomains or http", () => {
    expect(isAllowedExternal("https://doriterm.com/privacy/")).toBe(true);
    expect(isAllowedExternal("https://doriterm.com/telemetry/")).toBe(true);
    expect(isAllowedExternal("http://doriterm.com/privacy/")).toBe(false);
    expect(isAllowedExternal("https://evil.doriterm.com/privacy/")).toBe(false);
  });
});

const fromApp = { senderFrame: { url: `${APP_ORIGIN}/index.html` } };
const fromEvil = { senderFrame: { url: "https://evil.example/" } };
const launch = { "omo.channel": "stable", "omo.launch_kind": "cold" };

function setup(options: { fetch?: HttpFetch } = {}) {
  let preferences: TelemetryPreferences = { consent: "unset", analyticsEnabled: false, crashReportingEnabled: false };
  const saved: TelemetryPreferences[] = [];
  let flushes = 0;
  let hostForgets = 0;
  const queue = new MemoryTelemetryQueue();
  const installIds = new MemoryInstallIdStore();
  const crashIds = new MemoryInstallIdStore();
  const client = new TelemetryClient({
    surface: "desktop",
    serviceVersion: "0.1.38",
    osType: "darwin",
    hostArch: "arm64",
    env: {},
    featureEnabled: true,
    installIdStore: installIds,
    crashIdStore: crashIds,
    queue,
    preferencesStore: { read: () => preferences, write: (next) => (preferences = next) },
    hashInstallId: (id) => id,
    fetch: options.fetch ?? (async () => Response.json({}, { status: 202 })),
  });
  const handlers = telemetryHandlers({
    origin: APP_ORIGIN,
    client,
    savePreferences: async (next) => {
      saved.push(next);
      preferences = next;
      return { state: "synced" };
    },
    forgetHost: async () => {
      hostForgets += 1;
      return true;
    },
    flushSoon: () => {
      flushes += 1;
    },
  });
  return { handlers, queue, saved, installIds, crashIds, counts: () => ({ flushes, hostForgets }) };
}

describe("desktop telemetry IPC through the main-process SDK client", () => {
  test("refuses a non-app frame on every channel", async () => {
    const { handlers } = setup();
    expect(() => handlers.status(fromEvil)).toThrow();
    expect(() => handlers.track(fromEvil, "omo.doriterm_app_started", launch)).toThrow();
    await expect(handlers.setPreferences(fromEvil, {})).rejects.toThrow();
    await expect(handlers.forget(fromEvil)).rejects.toThrow();
  });

  test("drops renderer events until consent is accepted, then queues schema-valid ones and schedules a flush", async () => {
    const { handlers, queue, saved, counts } = setup();
    expect(handlers.track(fromApp, "omo.doriterm_app_started", launch)).toEqual({
      kind: "dropped",
      reason: "consent_unset",
    });
    expect(queue.size()).toBe(0);

    const answer = await handlers.setPreferences(fromApp, {
      consent: "accepted",
      analyticsEnabled: true,
      crashReportingEnabled: false,
    });
    expect(answer.hostSync).toEqual({ state: "synced" });
    expect(answer.status.analyticsAllowed).toBe(true);
    expect(saved).toHaveLength(1);

    expect(handlers.track(fromApp, "omo.doriterm_app_started", launch).kind).toBe("queued");
    expect(handlers.track(fromApp, "omo.doriterm_app_started", { "omo.hostname": "alice-mbp" }).kind).toBe("invalid");
    expect(handlers.track(fromApp, 42, launch).kind).toBe("invalid");
    expect(queue.size()).toBe(1);
    expect(counts().flushes).toBe(1);
  });

  test("opting out purges the main-process queue; malformed preferences change nothing", async () => {
    const { handlers, queue, saved } = setup();
    await handlers.setPreferences(fromApp, {
      consent: "accepted",
      analyticsEnabled: true,
      crashReportingEnabled: true,
    });
    handlers.track(fromApp, "omo.doriterm_app_started", launch);
    expect(queue.size()).toBe(1);

    const refused = await handlers.setPreferences(fromApp, { consent: "maybe" });
    expect(refused.hostSync).toEqual({ state: "unavailable", reason: "invalid preferences" });
    expect(saved).toHaveLength(1);

    const off = await handlers.setPreferences(fromApp, {
      consent: "declined",
      analyticsEnabled: false,
      crashReportingEnabled: false,
    });
    expect(off.status.analyticsAllowed).toBe(false);
    expect(queue.size()).toBe(0);
  });

  test("forget clears the app's telemetry identity and the bundled Host's", async () => {
    const { handlers, counts } = setup();
    const answer = await handlers.forget(fromApp);
    expect(answer.result).toMatchObject({ kind: "forgotten", hadInstallId: false });
    expect(answer.hostForgotten).toBe(true);
    expect(counts().hostForgets).toBe(1);
  });

  test("forget deletes the crash report id locally even when the collector request fails", async () => {
    const { handlers, installIds, crashIds, counts } = setup({
      fetch: async () => new Response(null, { status: 503 }),
    });
    installIds.readOrCreate();
    crashIds.readOrCreate();
    const answer = await handlers.forget(fromApp);
    expect(answer.result).toMatchObject({ kind: "remote_failed" });
    expect(crashIds.read()).toBeUndefined();
    expect(counts().hostForgets).toBe(1);
  });
});

describe("desktop saved preferences carry the crash id answer", () => {
  test("round trips agreed and declined, and reads an unknown value as never asked", () => {
    const dir = mkdtempSync(join(tmpdir(), "dd-tel-prefs-"));
    try {
      const file = join(dir, "telemetry.json");
      const base = { consent: "accepted", analyticsEnabled: true, crashReportingEnabled: true } as const;
      saveDesktopTelemetry(file, { ...base, crashId: "agreed" });
      expect(readSavedDesktopTelemetry(file)).toMatchObject({ ...base, crashId: "agreed" });
      saveDesktopTelemetry(file, { ...base, crashId: "declined" });
      expect(readSavedDesktopTelemetry(file)).toMatchObject({ ...base, crashId: "declined" });
      writeFileSync(file, JSON.stringify({ ...base, crashId: "maybe" }));
      expect(readSavedDesktopTelemetry(file)).toEqual(base);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
