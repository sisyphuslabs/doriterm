import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { MemoryInstallIdStore, MemoryTelemetryQueue, TelemetryClient } from "./client.ts";
import type { HttpFetch } from "./http-transport.ts";
import type { TelemetryPreferences } from "./types.ts";

const sha256 = (value: string): string => createHash("sha256").update(value).digest("hex");

function makeClient(options: {
  preferences: TelemetryPreferences;
  featureEnabled?: boolean;
  env?: Readonly<Record<string, string | undefined>>;
  fetch: HttpFetch;
}) {
  const installIds = new MemoryInstallIdStore();
  const crashIds = new MemoryInstallIdStore();
  const queue = new MemoryTelemetryQueue(100);
  let prefs = options.preferences;
  const client = new TelemetryClient({
    surface: "host",
    serviceVersion: "0.1.38",
    osType: "linux",
    hostArch: "amd64",
    featureEnabled: options.featureEnabled ?? false,
    env: options.env ?? {},
    endpoint: "https://t.omo.dev",
    installIdStore: installIds,
    crashIdStore: crashIds,
    queue,
    preferencesStore: {
      read: () => prefs,
      write: (next) => {
        prefs = next;
      },
    },
    hashInstallId: sha256,
    fetch: options.fetch,
    sleep: async () => {},
    random: () => 0,
    now: () => 1_700_000_000_000,
  });
  return { client, installIds, crashIds, queue };
}

describe("TelemetryClient lifecycle, zero-send, opt-out purge, and forget", () => {
  test("guarantees zero-send and zero install_id creation when consent is unset or feature flag is off", async () => {
    let calls = 0;
    const fetch: HttpFetch = async () => {
      calls += 1;
      return new Response("{}", { status: 200 });
    };

    const unset = makeClient({
      preferences: { consent: "unset", analyticsEnabled: false, crashReportingEnabled: false },
      featureEnabled: true,
      fetch,
    });
    const r1 = unset.client.track("omo.doriterm_host_started", {
      "omo.launch_mode": "standalone",
      "omo.mesh_enabled": false,
      "omo.paired_devices_count": 0,
    });
    expect(r1).toEqual({ kind: "dropped", reason: "consent_unset" });
    await unset.client.flush();
    expect(calls).toBe(0);
    expect(unset.installIds.read()).toBeUndefined();
    expect(unset.queue.size()).toBe(0);

    const flagOff = makeClient({
      preferences: { consent: "accepted", analyticsEnabled: true, crashReportingEnabled: true },
      featureEnabled: false,
      fetch,
    });
    const r2 = flagOff.client.track("omo.doriterm_host_started", {
      "omo.launch_mode": "standalone",
      "omo.mesh_enabled": false,
      "omo.paired_devices_count": 0,
    });
    expect(r2).toEqual({ kind: "dropped", reason: "feature_disabled" });
    await flagOff.client.flush();
    expect(calls).toBe(0);
    expect(flagOff.installIds.read()).toBeUndefined();
  });

  test("sends sha256(install_id) on OTLP wire and never leaks raw install_id", async () => {
    const wireBodies: string[] = [];
    const wireHeaders: Headers[] = [];
    const { client, installIds } = makeClient({
      preferences: { consent: "accepted", analyticsEnabled: true, crashReportingEnabled: true },
      featureEnabled: true,
      fetch: async (url, init) => {
        const headers = new Headers(init.headers);
        wireHeaders.push(headers);
        const body =
          typeof init.body === "string"
            ? init.body
            : init.body instanceof Uint8Array
              ? new TextDecoder().decode(init.body)
              : "";
        wireBodies.push(body);
        if (url.endsWith("/v1/register")) {
          const parsed: unknown = JSON.parse(body);
          const hash = typeof parsed === "object" && parsed !== null ? Reflect.get(parsed, "install_hash") : undefined;
          return new Response(JSON.stringify({ key: `v1.doriterm.${String(hash)}.A.${"b".repeat(43)}` }), {
            status: 200,
          });
        }
        return new Response("{}", { status: 200 });
      },
    });

    const tracked = client.track("omo.doriterm_host_started", {
      "omo.launch_mode": "standalone",
      "omo.mesh_enabled": false,
      "omo.paired_devices_count": 0,
    });
    expect(tracked.kind).toBe("queued");
    const flushed = await client.flush();
    expect(flushed).toEqual({ kind: "flushed", sent: 1, remaining: 0 });

    const rawId = installIds.read();
    expect(rawId).toBeDefined();
    expect(rawId).toMatch(/^[0-9a-f]{64}$/);
    const expectedHash = sha256(rawId ?? "");
    const logsBody = wireBodies[1] ?? "";
    expect(logsBody).toContain(expectedHash);
    expect(logsBody).not.toContain(rawId ?? "");
    for (const h of wireHeaders) {
      expect(h.get("x-omo-ingest-key") ?? "").not.toContain(rawId ?? "");
    }
  });

  test("immediately purges unsent offline queue on opt-out", async () => {
    let logAttempts = 0;
    const { client, queue } = makeClient({
      preferences: { consent: "accepted", analyticsEnabled: true, crashReportingEnabled: true },
      featureEnabled: true,
      fetch: async (url) => {
        if (url.endsWith("/v1/register")) {
          return new Response(JSON.stringify({ key: "k" }), { status: 200 });
        }
        logAttempts += 1;
        return new Response("", { status: 503 });
      },
    });

    client.track("omo.doriterm_host_started", {
      "omo.launch_mode": "standalone",
      "omo.mesh_enabled": false,
      "omo.paired_devices_count": 0,
    });
    expect(queue.size()).toBe(1);
    const offlineFlush = await client.flush();
    expect(offlineFlush.kind).toBe("deferred");
    expect(queue.size()).toBe(1);

    const beforeOptOut = logAttempts;
    client.updatePreferences({ consent: "declined", analyticsEnabled: false, crashReportingEnabled: false });
    expect(queue.size()).toBe(0);

    const afterOptOut = await client.flush();
    expect(afterOptOut.kind).toBe("disabled");
    expect(logAttempts).toBe(beforeOptOut);
  });

  test("forget purges offline queue, calls /v1/forget, and deletes or rotates install_id only on acceptance", async () => {
    let forgetStatus = 503;
    let forgetPayload = "";
    const { client, installIds, queue } = makeClient({
      preferences: { consent: "accepted", analyticsEnabled: true, crashReportingEnabled: true },
      featureEnabled: true,
      fetch: async (url, init) => {
        if (url.endsWith("/v1/forget")) {
          forgetPayload = String(init.body ?? "");
          return forgetStatus === 202
            ? new Response(JSON.stringify({ status: "scheduled", deadline_days: 30 }), { status: 202 })
            : new Response(JSON.stringify({ error: "try_later" }), { status: 503 });
        }
        return new Response("", { status: 503 });
      },
    });

    client.track("omo.doriterm_host_started", {
      "omo.launch_mode": "standalone",
      "omo.mesh_enabled": false,
      "omo.paired_devices_count": 0,
    });
    const originalId = installIds.read();
    expect(originalId).toBeDefined();
    expect(queue.size()).toBe(1);

    // Transient 503: queue is still purged immediately, but install_id is retained so the user can retry /v1/forget.
    const failedForget = await client.forget();
    expect(failedForget.kind).toBe("remote_failed");
    expect(queue.size()).toBe(0);
    expect(installIds.read()).toBe(originalId);

    // Retry succeeds with 202: local install_id is removed and consent opted out.
    forgetStatus = 202;
    const deleted = await client.forget();
    expect(deleted.kind).toBe("forgotten");
    expect(JSON.parse(forgetPayload)).toEqual({ install_id: originalId });
    expect(installIds.read()).toBeUndefined();

    // Rotate mode replaces local install_id with a brand-new 64-hex id.
    client.updatePreferences({ consent: "accepted", analyticsEnabled: true, crashReportingEnabled: true });
    client.track("omo.doriterm_host_started", {
      "omo.launch_mode": "standalone",
      "omo.mesh_enabled": false,
      "omo.paired_devices_count": 0,
    });
    const secondId = installIds.read();
    const rotated = await client.forget({ rotate: true });
    expect(rotated.kind).toBe("forgotten");
    const afterRotate = installIds.read();
    expect(afterRotate).toBeDefined();
    expect(afterRotate).not.toBe(secondId);
  });
});

describe("crash id consent in the telemetry client", () => {
  test("a usage-only change keeps crashId; turning crash reports off clears it", () => {
    const { client } = makeClient({
      preferences: { consent: "accepted", analyticsEnabled: true, crashReportingEnabled: true, crashId: "agreed" },
      featureEnabled: true,
      fetch: async () => new Response("{}", { status: 200 }),
    });
    expect(client.status().crashId).toBe("agreed");
    client.updatePreferences({
      consent: "accepted",
      analyticsEnabled: false,
      crashReportingEnabled: true,
      crashId: "agreed",
    });
    expect(client.status()).toMatchObject({
      analyticsEnabled: false,
      crashReportingEnabled: true,
      crashId: "agreed",
    });
    client.updatePreferences({
      consent: "accepted",
      analyticsEnabled: false,
      crashReportingEnabled: false,
      crashId: "declined",
    });
    expect(client.status().crashId).toBeUndefined();
    expect(client.status().crashReportingEnabled).toBe(false);
  });

  test("status carries the saved answer, including a no", () => {
    const { client } = makeClient({
      preferences: { consent: "accepted", analyticsEnabled: true, crashReportingEnabled: true, crashId: "declined" },
      featureEnabled: true,
      fetch: async () => new Response("{}", { status: 200 }),
    });
    expect(client.status()).toMatchObject({ crashId: "declined", crashReportingEnabled: true });
  });

  test("forget deletes the crash report id even when the remote erasure fails", async () => {
    const { client, installIds, crashIds } = makeClient({
      preferences: { consent: "accepted", analyticsEnabled: true, crashReportingEnabled: true, crashId: "agreed" },
      featureEnabled: true,
      fetch: async () => new Response(null, { status: 503 }),
    });
    installIds.readOrCreate();
    crashIds.readOrCreate();
    const result = await client.forget();
    expect(result.kind).toBe("remote_failed");
    expect(crashIds.read()).toBeUndefined();
  });
});

describe("closed-schema enforcement before the queue", () => {
  test("an out-of-enum value, an unknown attribute or an out-of-range count is refused and never queued", async () => {
    let calls = 0;
    const { client, queue, installIds } = makeClient({
      preferences: { consent: "accepted", analyticsEnabled: true, crashReportingEnabled: false },
      featureEnabled: true,
      fetch: async () => {
        calls += 1;
        return new Response("{}", { status: 200 });
      },
    });
    const refused = [
      client.track("omo.doriterm_feature_used", { "omo.feature": "secret_feature" }),
      client.track("omo.doriterm_feature_used", { "omo.feature": "dictation", "omo.path": "/home/me" }),
      client.track("omo.doriterm_daily_active", { "omo.day_utc": "2026-12-09", "omo.paired_hosts_count": 1001 }),
    ];
    expect(refused.map((result) => result.kind)).toEqual(["invalid", "invalid", "invalid"]);
    expect(queue.size()).toBe(0);
    expect(installIds.read()).toBeUndefined();
    await client.flush();
    expect(calls).toBe(0);
  });
});

describe("flush while a flush is in flight", () => {
  test("a second flush joins the first, so a queued record is posted once", async () => {
    const posted: string[] = [];
    let answer: ((response: Response) => void) | undefined;
    const { client } = makeClient({
      preferences: { consent: "accepted", analyticsEnabled: true, crashReportingEnabled: false },
      featureEnabled: true,
      fetch: async (url) => {
        const path = new URL(String(url)).pathname;
        if (path === "/v1/register") return new Response(JSON.stringify({ key: "k" }), { status: 200 });
        posted.push(path);
        return new Promise<Response>((resolve) => {
          answer = resolve;
        });
      },
    });
    client.track("omo.doriterm_feature_used", { "omo.feature": "dictation" });
    const first = client.flush();
    const second = client.flush();
    expect(second).toBe(first);
    await new Promise<void>((resolve) => setImmediate(resolve));
    answer?.(new Response("{}", { status: 200 }));
    expect(await first).toEqual({ kind: "flushed", sent: 1, remaining: 0 });
    expect(posted).toEqual(["/v1/logs"]);
  });
});

test("a record queued while a flush is in flight goes out in one more flush after it", async () => {
  const posted: number[] = [];
  const answers: ((response: Response) => void)[] = [];
  const { client, queue } = makeClient({
    preferences: { consent: "accepted", analyticsEnabled: true, crashReportingEnabled: false },
    featureEnabled: true,
    fetch: async (url, init) => {
      if (new URL(String(url)).pathname === "/v1/register")
        return new Response(JSON.stringify({ key: "k" }), { status: 200 });
      posted.push(String(init?.body ?? "").split('"logRecords"').length - 1);
      return new Promise<Response>((resolve) => answers.push(resolve));
    },
  });
  client.track("omo.doriterm_feature_used", { "omo.feature": "dictation" });
  const first = client.flush();
  await new Promise<void>((resolve) => setImmediate(resolve));
  client.track("omo.doriterm_feature_used", { "omo.feature": "keys_bar" });
  expect(client.flush()).toBe(first);
  answers.shift()?.(new Response("{}", { status: 200 }));
  await first;
  await new Promise<void>((resolve) => setImmediate(resolve));
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(posted).toHaveLength(2);
  answers.shift()?.(new Response("{}", { status: 200 }));
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(queue.size()).toBe(0);
});
