import { DEFAULT_TELEMETRY_PREFERENCES, type TelemetryStatus } from "@doriface/telemetry";
import { describe, expect, test } from "bun:test";
import { crashSurface, startCrashReporting, webSentryBuild } from "./crash-reporting.ts";
import { DISABLED_TELEMETRY_STATUS } from "./consent.ts";

const OFF: TelemetryStatus = { ...DISABLED_TELEMETRY_STATUS, featureEnabled: true };
const ON: TelemetryStatus = {
  ...OFF,
  ...DEFAULT_TELEMETRY_PREFERENCES,
  consent: "accepted",
  crashReportingEnabled: true,
  sentryAllowed: true,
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

  test("non-string build metadata cannot leak into the release name", () => {
    const env = { VITE_BUILD_VERSION: {}, VITE_BUILD_SHA: ["stub"] };
    expect(webSentryBuild(env, "web", "localhost").release).toBe("doriterm-app@");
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
  const reporter = startCrashReporting({
    store,
    env: {},
    build: BUILD,
    target,
    fetch: async (_url, init) => {
      sent.push(await new Response(init.body).text());
      return new Response(null, { status: 200 });
    },
  });
  const pageError = (message: string) =>
    target.dispatchEvent(Object.assign(new Event("error"), { error: new Error(message) }));

  pageError("before consent");
  await reporter.flush();
  expect(sent).toEqual([]);

  store.set(ON);
  pageError("while on");
  await reporter.flush();
  expect(sent.length).toBe(1);
  expect(sent[0]).toContain('"surface":"web"');

  store.set({ ...ON, crashReportingEnabled: false, sentryAllowed: false });
  pageError("after opt-out");
  target.dispatchEvent(Object.assign(new Event("unhandledrejection"), { reason: new Error("rejected") }));
  await reporter.flush();
  expect(sent.length).toBe(1);
  await reporter.stop();
});
