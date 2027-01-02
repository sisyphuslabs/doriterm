import { describe, expect, test } from "bun:test";
import {
  MemoryInstallIdStore,
  MemoryTelemetryQueue,
  TelemetryClient,
  type TelemetryPreferences,
} from "@doriface/telemetry";
import { allowedExternal } from "../src/config/external.ts";
import { APP_ORIGIN } from "../src/config/origin.ts";
import { telemetryHandlers } from "../src/main/ipc-telemetry-handlers.ts";

describe("doriterm.com privacy and telemetry external link allowlist", () => {
  test("allows exact https://doriterm.com notice links and refuses subdomains or http", () => {
    expect(allowedExternal("https://doriterm.com/privacy/")).toBe("https://doriterm.com/privacy/");
    expect(allowedExternal("https://doriterm.com/telemetry/")).toBe("https://doriterm.com/telemetry/");
    expect(allowedExternal("http://doriterm.com/privacy/")).toBeUndefined();
    expect(allowedExternal("https://evil.doriterm.com/privacy/")).toBeUndefined();
  });
});

const fromApp = { senderFrame: { url: `${APP_ORIGIN}/index.html` } };
const fromEvil = { senderFrame: { url: "https://evil.example/" } };
const launch = { "omo.channel": "stable", "omo.launch_kind": "cold" };

function setup() {
  let preferences: TelemetryPreferences = { consent: "unset", analyticsEnabled: false, crashReportingEnabled: false };
  const saved: TelemetryPreferences[] = [];
  let flushes = 0;
  let hostForgets = 0;
  const queue = new MemoryTelemetryQueue();
  const client = new TelemetryClient({
    surface: "desktop",
    serviceVersion: "0.1.38",
    osType: "darwin",
    hostArch: "arm64",
    env: {},
    featureEnabled: true,
    installIdStore: new MemoryInstallIdStore(),
    queue,
    preferencesStore: { read: () => preferences, write: (next) => (preferences = next) },
    hashInstallId: (id) => id,
    fetch: async () => Response.json({}, { status: 202 }),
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
  return { handlers, queue, saved, counts: () => ({ flushes, hostForgets }) };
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
});
