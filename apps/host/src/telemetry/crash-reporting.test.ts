import { describe, expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SentryBuild } from "@doriface/sentry";
import { HOST_SENTRY_BUILD, startHostCrashReporting } from "./crash-reporting.ts";
import { HostTelemetrySurface } from "./host-telemetry.ts";

const FIXTURE = join(import.meta.dir, "crash-reporting.fixture.ts");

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

const exits: number[] = [];
const options = (telemetry: HostTelemetrySurface, sent: string[], events: EventEmitter) => ({
  telemetry,
  env: {},
  build: RELEASE_BUILD,
  process: events,
  log: () => undefined,
  exit: (code: number) => {
    exits.push(code);
  },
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
      expect(events.listenerCount("uncaughtException")).toBe(0);

      telemetry.setPreferences({ consent: "accepted", crashReportingEnabled: true, crashId: "agreed" });
      expect(events.listenerCount("uncaughtException")).toBe(1);
      events.emit("uncaughtException", new Error("host crashed"));
      await reporter.flush();
      expect(sent.length).toBe(1);
      expect(sent[0]).toContain('"surface":"host"');
      expect(sent[0]).toContain(`"user":{"id":"${telemetry.crashIds.read()}"}`);
      expect(telemetry.hasInstallId()).toBe(false);
      expect(exits.at(-1)).toBe(1);

      telemetry.setPreferences({ crashReportingEnabled: false });
      expect(existsSync(telemetry.crashIds.filePath)).toBe(false);
      expect(events.listenerCount("uncaughtException")).toBe(0);
      events.emit("uncaughtException", new Error("after opt-out"));
      await reporter.flush();
      expect(sent.length).toBe(1);
      await reporter.stop();
    });
  });

  test("an existing opt-in sends no user until crashId is agreed, then the id, and a decline removes it", async () => {
    await withHost(async (telemetry, sent, events) => {
      telemetry.setPreferences({ consent: "accepted", crashReportingEnabled: true });
      telemetry.crashIds.readOrCreate();
      const reporter = startHostCrashReporting(options(telemetry, sent, events));
      expect(existsSync(telemetry.crashIds.filePath)).toBe(false);
      reporter.capture(new Error("before yes"));
      await reporter.flush();
      expect(sent.length).toBe(1);
      expect(sent[0]).not.toContain('"user"');

      telemetry.setPreferences({ crashId: "agreed" });
      reporter.capture(new Error("after yes"));
      await reporter.flush();
      expect(sent.length).toBe(2);
      expect(sent[1]).toContain(`"user":{"id":"${telemetry.crashIds.read()}"}`);

      telemetry.setPreferences({ crashId: "declined" });
      expect(existsSync(telemetry.crashIds.filePath)).toBe(false);
      reporter.capture(new Error("after declined"));
      await reporter.flush();
      expect(sent.length).toBe(3);
      expect(sent[2]).not.toContain('"user"');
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
      events.emit("uncaughtException", new Error("x"));
      await reporter.flush();
      expect(reporter.running).toBe(false);
      expect(sent).toEqual([]);
    });
  });

  test("turning crash reports off while no host runs deletes the id as well", async () => {
    await withHost(async (telemetry) => {
      telemetry.setPreferences({ consent: "accepted", crashReportingEnabled: true });
      telemetry.crashIds.readOrCreate();
      telemetry.setPreferences({ analyticsEnabled: true });
      expect(existsSync(telemetry.crashIds.filePath)).toBe(true);
      telemetry.setPreferences({ consent: "declined", analyticsEnabled: false, crashReportingEnabled: false });
      expect(existsSync(telemetry.crashIds.filePath)).toBe(false);
    });
  });

  test("stop() stops following the preferences: a later opt-in starts nothing", async () => {
    await withHost(async (telemetry, sent, events) => {
      const reporter = startHostCrashReporting(options(telemetry, sent, events));
      await reporter.stop();
      telemetry.setPreferences({ consent: "accepted", crashReportingEnabled: true });
      expect(reporter.running).toBe(false);
      expect(events.listenerCount("uncaughtException")).toBe(0);
    });
  });

  test("an uncaught exception's report reaches the ingest before the host process exits with 1", async () => {
    const envelopes: string[] = [];
    const ingest = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      async fetch(request) {
        envelopes.push(await request.text());
        return new Response(null, { status: 200 });
      },
    });
    try {
      const child = Bun.spawn([process.execPath, FIXTURE], {
        env: { PATH: process.env["PATH"] ?? "", DSN: `http://k@127.0.0.1:${ingest.port}/1` },
        stdout: "pipe",
        stderr: "pipe",
      });
      const [code, stdout, stderr] = await Promise.all([
        child.exited,
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
      ]);
      expect(code).toBe(1);
      expect(stdout).toContain("exit 1 after the ingest answered: true");
      expect(stderr).toContain("host fell over");
      expect(envelopes.length).toBe(1);
      expect(envelopes[0]).toContain("host fell over");
      expect(envelopes[0]).toContain('"surface":"host"');
    } finally {
      await ingest.stop(true);
    }
  });
});
