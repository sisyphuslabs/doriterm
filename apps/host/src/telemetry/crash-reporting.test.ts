import { describe, expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SentryBuild } from "@doriface/sentry";
import { HOST_SENTRY_BUILD, startHostCrashReporting } from "./crash-reporting.ts";
import { HostTelemetrySurface } from "./host-telemetry.ts";

const RELEASE_BUILD: SentryBuild = {
  ...HOST_SENTRY_BUILD,
  dsn: "https://k@o1.ingest.us.sentry.io/2",
  production: true,
};

async function withHost(run: (host: HostTelemetrySurface, sent: string[], events: EventEmitter) => Promise<void>) {
  const dir = mkdtempSync(join(tmpdir(), "dh-crash-"));
  const sent: string[] = [];
  const events = new EventEmitter();
  const telemetry = new HostTelemetrySurface({ stateDir: dir, env: {}, featureEnabled: true });
  try {
    await run(telemetry, sent, events);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const options = (telemetry: HostTelemetrySurface, sent: string[], events: EventEmitter) => ({
  telemetry,
  env: {},
  build: RELEASE_BUILD,
  process: events,
  fetch: async (_url: string, init: RequestInit) => {
    sent.push(String(init.body));
    return new Response(null, { status: 200 });
  },
});

describe("host crash reporting", () => {
  test("a host built without a DSN never reports", () => {
    expect(HOST_SENTRY_BUILD.dsn).toBeUndefined();
    expect(HOST_SENTRY_BUILD.production).toBe(false);
  });

  test("follows the host's preferences: nothing before opt-in or after opt-out, a crash while on", async () => {
    await withHost(async (telemetry, sent, events) => {
      const reporter = startHostCrashReporting(options(telemetry, sent, events));
      expect(reporter.running).toBe(false);
      expect(events.listenerCount("uncaughtExceptionMonitor")).toBe(0);

      telemetry.setPreferences({ consent: "accepted", crashReportingEnabled: true });
      expect(events.listenerCount("uncaughtExceptionMonitor")).toBe(1);
      events.emit("uncaughtExceptionMonitor", new Error("host crashed"));
      await reporter.flush();
      expect(sent.length).toBe(1);
      expect(sent[0]).toContain('"surface":"host"');

      telemetry.setPreferences({ crashReportingEnabled: false });
      expect(events.listenerCount("uncaughtExceptionMonitor")).toBe(0);
      events.emit("uncaughtExceptionMonitor", new Error("after opt-out"));
      await reporter.flush();
      expect(sent.length).toBe(1);
      await reporter.stop();
    });
  });

  test("DORITERM_DISABLE_SENTRY=1 keeps it off even with crash reports chosen", async () => {
    await withHost(async (telemetry, sent, events) => {
      telemetry.setPreferences({ consent: "accepted", crashReportingEnabled: true });
      const reporter = startHostCrashReporting({
        ...options(telemetry, sent, events),
        env: { DORITERM_DISABLE_SENTRY: "1" },
      });
      events.emit("uncaughtExceptionMonitor", new Error("x"));
      await reporter.flush();
      expect(reporter.running).toBe(false);
      expect(sent).toEqual([]);
    });
  });
});
