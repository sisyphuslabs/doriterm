import { describe, expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import {
  MemoryInstallIdStore,
  MemoryTelemetryQueue,
  TelemetryClient,
  type TelemetryPreferences,
} from "@doriface/telemetry";
import { DEFAULT_TELEMETRY_PREFERENCES } from "@doriface/telemetry";
import { crashReportingStateOf } from "@doriface/sentry";
import { desktopSentryBuild, startDesktopCrashReporting } from "../src/main/crash-reporting.ts";
import { telemetryHandlers } from "../src/main/ipc-telemetry-handlers.ts";

const APP_ORIGIN = "doriface://app";
const fromApp = { senderFrame: { url: `${APP_ORIGIN}/index.html` } };

describe("desktop main-process crash reporting", () => {
  test("a build without a DSN never reports", () => {
    const build = desktopSentryBuild("0.1.30");
    expect(build.dsn).toBeUndefined();
    expect(build.production).toBe(false);
    expect(build.release).toBe("doriterm-app@0.1.30");
  });

  test("watches uncaught exceptions only between opting in and opting out through Settings", async () => {
    let preferences: TelemetryPreferences = { ...DEFAULT_TELEMETRY_PREFERENCES };
    const client = new TelemetryClient({
      surface: "desktop",
      serviceVersion: "0.1.30",
      osType: "darwin",
      hostArch: "arm64",
      env: {},
      featureEnabled: true,
      installIdStore: new MemoryInstallIdStore(),
      queue: new MemoryTelemetryQueue(),
      preferencesStore: { read: () => preferences, write: (next) => (preferences = next) },
      hashInstallId: (id) => id,
      fetch: async () => Response.json({}, { status: 202 }),
    });
    const events = new EventEmitter();
    const crashIds = new MemoryInstallIdStore();
    crashIds.readOrCreate();
    const crashes = startDesktopCrashReporting({
      status: client.status(),
      env: {},
      crashIds,
      build: { ...desktopSentryBuild("0.1.30"), dsn: "https://k@o1.ingest.us.sentry.io/4", production: true },
      process: events,
    });
    const handlers = telemetryHandlers({
      origin: APP_ORIGIN,
      client,
      savePreferences: async (next) => {
        preferences = next;
        return { state: "synced" };
      },
      onStatus: (status) => crashes.apply(crashReportingStateOf(status)),
      forgetHost: async () => true,
      flushSoon: () => undefined,
    });
    expect(events.listenerCount("uncaughtExceptionMonitor")).toBe(0);

    await handlers.setPreferences(fromApp, {
      consent: "accepted",
      analyticsEnabled: false,
      crashReportingEnabled: true,
    });
    expect(events.listenerCount("uncaughtExceptionMonitor")).toBe(1);
    // Crash reports are on, but no yes was recorded yet: a stored id goes and none is made.
    expect(crashIds.read()).toBeUndefined();
    await handlers.setPreferences(fromApp, {
      consent: "accepted",
      analyticsEnabled: false,
      crashReportingEnabled: true,
      crashId: "agreed",
    });
    expect(crashIds.readOrCreate()).toMatch(/^[0-9a-f]{64}$/);

    await handlers.setPreferences(fromApp, {
      consent: "declined",
      analyticsEnabled: false,
      crashReportingEnabled: false,
    });
    expect(events.listenerCount("uncaughtExceptionMonitor")).toBe(0);
    expect(crashIds.read()).toBeUndefined();
    await crashes.stop();
  });
});
