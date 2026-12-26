import { DEFAULT_TELEMETRY_PREFERENCES, type TelemetryStatus } from "@doriface/telemetry";
import { describe, expect, test } from "bun:test";
import { crashSurface, startCrashReporting, webSentryBuild } from "./crash-reporting.ts";
import { CRASH_ID_KEY, TELEMETRY_INSTALL_ID_KEY } from "./browser-stores.ts";
import { DISABLED_TELEMETRY_STATUS } from "./consent.ts";

const OFF: TelemetryStatus = { ...DISABLED_TELEMETRY_STATUS, featureEnabled: true };
const ON: TelemetryStatus = {
  ...OFF,
  ...DEFAULT_TELEMETRY_PREFERENCES,
  consent: "accepted",
  crashReportingEnabled: true,
  sentryAllowed: true,
  crashId: "agreed",
};

function fakeStore(initial: TelemetryStatus) {
  const listeners = new Set<() => void>();
  const store = {
    snapshot: { status: initial },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    set(status: TelemetryStatus) {
      store.snapshot = { status };
      for (const listener of listeners) listener();
    },
  };
  return store;
}

const BUILD = webSentryBuild(
  {
    VITE_SENTRY_DSN: "https://k@o1.ingest.us.sentry.io/3",
    PROD: true,
    VITE_BUILD_VERSION: "0.1.30",
    VITE_BUILD_SHA: "",
  },
  "web",
  "app.doriterm.com",
);

describe("webSentryBuild", () => {
  test("a bundle built without a DSN, or in development, never reports", () => {
    const dev = webSentryBuild({ PROD: false, VITE_BUILD_VERSION: "0.1.30" }, "web", "localhost");
    expect(dev.dsn).toBeUndefined();
    expect(dev.production).toBe(false);
  });

  test("names the release the source maps were uploaded under, and staging apart", () => {
    const deployed = webSentryBuild(
      { VITE_SENTRY_DSN: "x", PROD: true, VITE_BUILD_VERSION: "0.1.30", VITE_BUILD_SHA: "0123456789abcdef" },
      "web",
      "staging.app.doriterm.com",
    );
    expect(deployed.release).toBe("doriterm-app@0.1.30+0123456789ab");
    expect(deployed.environment).toBe("staging");
    expect(BUILD.release).toBe("doriterm-app@0.1.30");
  });
});

test("the desktop app's window reports as the desktop renderer", () => {
  expect(crashSurface({ doriface: {} })).toBe("desktop-renderer");
  expect(crashSurface({})).toBe("web");
});

test("page errors are sent only while the consent store allows crash reports", async () => {
  const sent: string[] = [];
  const target = new EventTarget();
  const store = fakeStore(OFF);
  const kept = new Map<string, string>([[TELEMETRY_INSTALL_ID_KEY, "a".repeat(64)]]);
  const storage = {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
    removeItem: (key: string) => void kept.delete(key),
  };
  const reporter = startCrashReporting({
    store,
    env: {},
    storage,
    build: BUILD,
    target,
    fetch: async (_url, init) => {
      sent.push(String(init.body));
      return new Response(null, { status: 200 });
    },
  });
  const pageError = (message: string) =>
    target.dispatchEvent(Object.assign(new Event("error"), { error: new Error(message) }));

  pageError("before consent");
  await reporter.flush();
  expect(sent).toEqual([]);
  expect(kept.has(CRASH_ID_KEY)).toBe(false);

  store.set(ON);
  pageError("while on");
  await reporter.flush();
  expect(sent.length).toBe(1);
  expect(sent[0]).toContain('"surface":"web"');
  expect(sent[0]).toContain(`"user":{"id":"${kept.get(CRASH_ID_KEY)}"}`);
  expect(sent[0]).not.toContain("a".repeat(64));

  store.set({ ...ON, crashReportingEnabled: false, sentryAllowed: false });
  pageError("after opt-out");
  target.dispatchEvent(Object.assign(new Event("unhandledrejection"), { reason: new Error("rejected") }));
  await reporter.flush();
  expect(sent.length).toBe(1);
  expect([...kept.keys()]).toEqual([TELEMETRY_INSTALL_ID_KEY]);
  await reporter.stop();
});

test("the crash id is sent only while crashId is agreed, without a restart", async () => {
  const sent: string[] = [];
  const target = new EventTarget();
  const store = fakeStore({ ...ON, crashId: undefined });
  const kept = new Map<string, string>([[CRASH_ID_KEY, "b".repeat(64)]]);
  const storage = {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
    removeItem: (key: string) => void kept.delete(key),
  };
  const reporter = startCrashReporting({
    store,
    env: {},
    storage,
    build: BUILD,
    target,
    fetch: async (_url, init) => {
      sent.push(String(init.body));
      return new Response(null, { status: 200 });
    },
  });
  const pageError = (message: string) =>
    target.dispatchEvent(Object.assign(new Event("error"), { error: new Error(message) }));

  pageError("before yes");
  await reporter.flush();
  expect(sent.length).toBe(1);
  expect(sent[0]).not.toContain('"user"');
  expect(kept.has(CRASH_ID_KEY)).toBe(false);

  store.set({ ...ON, crashId: "declined" });
  pageError("declined");
  await reporter.flush();
  expect(sent.length).toBe(2);
  expect(sent[1]).not.toContain('"user"');

  store.set(ON);
  pageError("agreed");
  await reporter.flush();
  expect(sent.length).toBe(3);
  expect(sent[2]).toContain(`"user":{"id":"${kept.get(CRASH_ID_KEY)}"}`);
  await reporter.stop();
});
