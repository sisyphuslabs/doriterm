import { CloseCode } from "@doriface/relay-client";
import type { HttpFetch } from "@doriface/telemetry";
import { validateEvent } from "@doriface/telemetry-schema";
import { describe, expect, test } from "bun:test";
import type { StorageLike } from "../storage/guarded.ts";
import { browserTelemetryBackend } from "./browser-backend.ts";
import {
  sha256Hex,
  TELEMETRY_INSTALL_ID_KEY,
  TELEMETRY_PREFERENCES_KEY,
  TELEMETRY_QUEUE_KEY,
} from "./browser-stores.ts";
import { TelemetryConsentStore } from "./consent.ts";
import {
  clampAttemptCount,
  clampLatencyMs,
  meshOutcomeFromCloseCode,
  pairErrorFromCloseCode,
  safeServiceVersion,
  sessionTransportOf,
} from "./event-mapping.ts";
import { isTelemetryFeatureEnabled, TELEMETRY_LINKS } from "./feature-flag.ts";

function memoryStorage(): StorageLike & { readonly data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    },
    removeItem: (key) => {
      data.delete(key);
    },
  };
}

interface RecordedRequest {
  readonly path: string;
  readonly headers: Headers;
  readonly body: string;
}

function fakeCollector() {
  const requests: RecordedRequest[] = [];
  const waiters = new Map<string, () => void>();
  const fetch: HttpFetch = async (url, init) => {
    const path = new URL(url).pathname;
    const body = await new Response(init.body).text();
    requests.push({ path, headers: new Headers(init.headers), body });
    waiters.get(path)?.();
    if (path === "/v1/register") return Response.json({ key: "ingest-key" });
    if (path === "/v1/forget") return Response.json({ status: "scheduled", deadline_days: 30 }, { status: 202 });
    return Response.json({});
  };
  const next = (path: string): Promise<void> =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`no request to ${path}`)), 5_000);
      waiters.set(path, () => {
        clearTimeout(timer);
        waiters.delete(path);
        resolve();
      });
    });
  return { requests, fetch, next };
}

function setup(options: { featureEnabled?: boolean; env?: Readonly<Record<string, string>> } = {}) {
  const storage = memoryStorage();
  const collector = fakeCollector();
  const backend = browserTelemetryBackend({
    storage,
    env: options.env ?? {},
    featureEnabled: options.featureEnabled ?? true,
    surface: "web",
    serviceVersion: "0.1.38",
    osType: "linux",
    fetch: collector.fetch,
    flushDelayMs: 0,
  });
  return { storage, collector, backend, store: new TelemetryConsentStore(backend) };
}

const launch = { "omo.channel": "stable", "omo.launch_kind": "cold" } as const;

describe("telemetry feature flag and links", () => {
  test("feature flag is ON by default and notice links target doriterm.com", () => {
    expect(isTelemetryFeatureEnabled({})).toBe(true);
    expect(isTelemetryFeatureEnabled({ __DORITERM_TELEMETRY_ENABLED__: false })).toBe(false);
    expect(isTelemetryFeatureEnabled({ __DORITERM_TELEMETRY_ENABLED__: true })).toBe(true);
    expect(TELEMETRY_LINKS.privacy).toBe("https://doriterm.com/privacy/");
    expect(TELEMETRY_LINKS.telemetry).toBe("https://doriterm.com/telemetry/");
  });
});

describe("first-run consent zero-send invariants", () => {
  test("feature flag OFF hides the first-run modal and never queues or mints an install_id", async () => {
    const { storage, collector, store } = setup({ featureEnabled: false });
    expect(store.snapshot.showFirstRunConsent).toBe(false);
    await store.choose({ usageAnalytics: true, crashReporting: true });
    expect(await store.track("omo.doriterm_app_started", launch)).toBe(false);
    expect(storage.data.has(TELEMETRY_INSTALL_ID_KEY)).toBe(false);
    expect(storage.data.has(TELEMETRY_QUEUE_KEY)).toBe(false);
    expect(collector.requests).toEqual([]);
  });

  test("an undecided first run shows the modal and sends nothing", async () => {
    const { storage, collector, store } = setup();
    expect(store.snapshot.showFirstRunConsent).toBe(true);
    expect(await store.track("omo.doriterm_app_started", launch)).toBe(false);
    expect(storage.data.has(TELEMETRY_INSTALL_ID_KEY)).toBe(false);
    expect(collector.requests).toEqual([]);
  });

  test("Decline all settles the modal, persists the choice, and sends nothing", async () => {
    const { storage, collector, store } = setup();
    await store.declineAll();
    expect(store.snapshot.showFirstRunConsent).toBe(false);
    expect(JSON.parse(storage.data.get(TELEMETRY_PREFERENCES_KEY) ?? "{}")).toMatchObject({
      consent: "declined",
      analyticsEnabled: false,
      crashReportingEnabled: false,
    });
    expect(await store.track("omo.doriterm_app_started", launch)).toBe(false);
    expect(collector.requests).toEqual([]);
  });

  test("Do Not Track overrides accepted consent for analytics and crash reports", async () => {
    const { collector, store } = setup({ env: { DO_NOT_TRACK: "1" } });
    await store.choose({ usageAnalytics: true, crashReporting: true });
    expect(store.snapshot.usageOn).toBe(false);
    expect(store.snapshot.crashOn).toBe(false);
    expect(await store.track("omo.doriterm_app_started", launch)).toBe(false);
    expect(collector.requests).toEqual([]);
  });
});

describe("OTLP delivery, opt-out queue deletion, and /v1/forget through the shared SDK", () => {
  test("accepted consent sends schema-valid OTLP logs carrying only the hashed install_id", async () => {
    const { storage, collector, store } = setup();
    await store.choose({ usageAnalytics: true, crashReporting: false });
    const sent = collector.next("/v1/logs");
    expect(await store.track("omo.doriterm_app_started", launch)).toBe(true);
    await sent;

    const installId = storage.data.get(TELEMETRY_INSTALL_ID_KEY) ?? "";
    expect(installId).toMatch(/^[0-9a-f]{64}$/);
    const logs = collector.requests.find((request) => request.path === "/v1/logs");
    expect(logs?.headers.get("x-omo-ingest-key")).toBe("ingest-key");
    expect(logs?.body).toContain(await sha256Hex(installId));
    expect(logs?.body).toContain("omo.doriterm_app_started");
    expect(collector.requests.some((request) => request.body.includes(installId))).toBe(false);
  });

  test("acknowledging one tab's batch cannot erase the record another tab queues during removal", async () => {
    const storage = memoryStorage();
    const options = {
      storage,
      env: {},
      featureEnabled: true,
      surface: "web",
      serviceVersion: "0.1.38",
      osType: "linux",
      fetch: fakeCollector().fetch,
      flushDelayMs: 0,
    } as const;
    const a = browserTelemetryBackend(options);
    const b = browserTelemetryBackend(options);
    const saved = Object.getOwnPropertyDescriptor(navigator, "locks");
    const tails = new Map<string, Promise<void>>();
    Object.defineProperty(navigator, "locks", {
      configurable: true,
      value: {
        request: async <T>(name: string, run: () => Promise<T>) => {
          const previous = tails.get(name);
          const release = Promise.withResolvers<void>();
          tails.set(name, release.promise);
          try {
            // An uncontended writer in the other tab can run before this tab's storage call finishes.
            if (previous !== undefined) await previous;
            return await run();
          } finally {
            release.resolve();
            if (tails.get(name) === release.promise) tails.delete(name);
          }
        },
      },
    });
    try {
      await new TelemetryConsentStore(a).setUsageAnalytics(true);
      a.client.track("omo.doriterm_app_started", launch);
      let queued: Promise<boolean> | undefined;
      const remove = storage.removeItem;
      storage.removeItem = (key) => {
        // A has read the old batch and is about to delete the now-empty queue. Start B's write at that exact point.
        if (key === TELEMETRY_QUEUE_KEY && queued === undefined) queued = b.track("omo.doriterm_app_started", launch);
        remove(key);
      };
      expect((await a.client.flush()).kind).toBe("flushed");
      expect(await queued).toBe(true);
      expect(b.client.status().queuedCount).toBe(1);
    } finally {
      if (saved === undefined) Reflect.deleteProperty(navigator, "locks");
      else Object.defineProperty(navigator, "locks", saved);
    }
  });

  test("a queued event survives a crash-only change but cannot cross a new usage grant", async () => {
    const { storage, backend } = setup();
    const other = browserTelemetryBackend({
      storage,
      env: {},
      featureEnabled: true,
      surface: "web",
      serviceVersion: "0.1.38",
      osType: "linux",
      fetch: fakeCollector().fetch,
    });
    const choice = { consent: "accepted", analyticsEnabled: true, crashReportingEnabled: false } as const;
    await other.setPreferences({ ...choice, updatedAt: "2026-01-01T00:00:00.000Z" });
    const saved = Object.getOwnPropertyDescriptor(navigator, "locks");
    const change = { ...choice, crashReportingEnabled: true, updatedAt: "2026-01-02T00:00:00.000Z" };
    // Hold the next queue writer while a second tab commits its preference change.
    const hold = () => {
      const gate = Promise.withResolvers<void>();
      Object.defineProperty(navigator, "locks", {
        configurable: true,
        value: { request: (_name: string, write: () => Promise<boolean>) => gate.promise.then(write) },
      });
      const queued = backend.track("omo.doriterm_app_started", launch);
      if (saved === undefined) Reflect.deleteProperty(navigator, "locks");
      else Object.defineProperty(navigator, "locks", saved);
      return { queued, release: gate.resolve };
    };

    const allowed = hold();
    await other.setPreferences(change);
    allowed.release();
    expect(await allowed.queued).toBe(true);
    expect(backend.client.status().queuedCount).toBe(1);

    const stale = hold();
    // The clock can report the same millisecond for withdrawal and re-acceptance.
    await other.setPreferences({ ...change, analyticsEnabled: false });
    await other.setPreferences(change);
    stale.release();
    expect(await stale.queued).toBe(false);
    expect(backend.client.status().queuedCount).toBe(0);
  });

  test("turning usage analytics off deletes the unsent local queue immediately", async () => {
    const { storage, store } = setup();
    await store.choose({ usageAnalytics: true, crashReporting: true });
    expect(await store.track("omo.doriterm_app_started", launch)).toBe(true);
    expect(storage.data.has(TELEMETRY_QUEUE_KEY)).toBe(true);
    await store.setUsageAnalytics(false);
    expect(storage.data.has(TELEMETRY_QUEUE_KEY)).toBe(false);
    expect(store.snapshot.crashOn).toBe(true);
  });

  test("forget posts /v1/forget with the install_id, deletes it locally, and opts out", async () => {
    const { storage, collector, store } = setup();
    await store.choose({ usageAnalytics: true, crashReporting: false });
    const sent = collector.next("/v1/logs");
    expect(await store.track("omo.doriterm_app_started", launch)).toBe(true);
    await sent;
    const installId = storage.data.get(TELEMETRY_INSTALL_ID_KEY);

    const answer = await store.forget();
    expect(answer.result).toMatchObject({ kind: "forgotten", remoteScheduled: true, deadlineDays: 30 });
    const forget = collector.requests.find((request) => request.path === "/v1/forget");
    expect(JSON.parse(forget?.body ?? "{}")).toEqual({ install_id: installId });
    expect(storage.data.has(TELEMETRY_INSTALL_ID_KEY)).toBe(false);
    expect(store.snapshot.usageOn).toBe(false);
  });

  test("forget without an install_id clears local state and sends nothing", async () => {
    const { collector, store } = setup();
    const answer = await store.forget();
    expect(answer.result).toMatchObject({ kind: "forgotten", hadInstallId: false, remoteScheduled: false });
    expect(collector.requests).toEqual([]);
  });
});

describe("app facts map onto the closed schema", () => {
  test("pairing and mesh close-code mappings yield values the schema accepts", () => {
    const codes = [...Object.values(CloseCode), undefined, 4999];
    for (const code of codes) {
      const closeCode = typeof code === "number" ? code : undefined;
      const pairing = pairErrorFromCloseCode(closeCode);
      expect(
        validateEvent("omo.doriterm_pairing_attempted", {
          "log.record.uid": "00000000-0000-4000-8000-000000000001",
          "omo.traffic": "product",
          "omo.pairing_method": "code",
          "omo.outcome": pairing.outcome,
          "omo.error_code": pairing.errorCode,
        }),
      ).toEqual({ ok: true });
      expect(
        validateEvent("omo.doriterm_mesh_action", {
          "log.record.uid": "00000000-0000-4000-8000-000000000001",
          "omo.traffic": "product",
          "omo.action": "join",
          "omo.outcome": meshOutcomeFromCloseCode(closeCode),
        }),
      ).toEqual({ ok: true });
    }
  });

  test("versions, transports, and integer bounds are normalized", () => {
    expect(safeServiceVersion("v0.1.38")).toBe("0.1.38");
    expect(safeServiceVersion("0.1.38-dev")).toBe("0.1.38");
    expect(safeServiceVersion("0.1.38 (debug build on alice-mbp)")).toBe("0.0.0");
    expect(sessionTransportOf("loopback")).toBe("local");
    expect(clampLatencyMs(-5)).toBeUndefined();
    expect(clampLatencyMs(9_999_999)).toBe(600_000);
    expect(clampAttemptCount(0)).toBe(1);
  });
});
