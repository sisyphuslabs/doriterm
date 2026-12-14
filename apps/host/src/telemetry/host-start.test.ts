import { afterEach, describe, expect, test } from "bun:test";
import type { TrackResult } from "@doriface/telemetry";
import { DiskTelemetryQueue } from "@doriface/telemetry/node";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DAILY_ACTIVE_FILE, DailyActive, untilNextUtcDay, utcDay } from "./daily-active.ts";
import { HostEvents } from "./host-events.ts";
import { launchModeOf, startHostTelemetry } from "./host-start.ts";
import { HostTelemetrySurface } from "./host-telemetry.ts";
import { type HostUsageSummary, USAGE_COUNTS_FILE } from "./usage-counts.ts";
import { HostUsageDay } from "./usage-day.ts";
import { virtualTime } from "./virtual-time.test-support.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const stateDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "dh-days-"));
  dirs.push(dir);
  return dir;
};

const DEC_9 = Date.UTC(2026, 11, 9, 22, 15);

describe("daily_active once per UTC day", () => {
  test("a UTC day starts at midnight UTC", () => {
    expect(utcDay(DEC_9)).toBe("2026-12-09");
    expect(untilNextUtcDay(DEC_9)).toBe(105 * 60_000);
    expect(utcDay(DEC_9 + untilNextUtcDay(DEC_9))).toBe("2026-12-10");
  });

  test("sends once a day, at start and at each UTC midnight; a dropped day is not marked and is tried again", () => {
    const dir = stateDir();
    const time = virtualTime(DEC_9);
    const sent: string[] = [];
    let answer: TrackResult["kind"] = "dropped";
    const daily = new DailyActive({
      stateDir: dir,
      now: time.now,
      timer: time.timer,
      send: (day) => {
        sent.push(`${day} ${answer}`);
        return answer === "queued" ? { kind: "queued", id: day } : { kind: "dropped", reason: "consent_unset" };
      },
      log: () => {},
    });
    daily.start();
    expect(time.armedAt()).toBe(Date.UTC(2026, 11, 10));
    answer = "queued";
    daily.tick();
    daily.tick();
    time.fire();
    time.fire();
    expect(sent).toEqual(["2026-12-09 dropped", "2026-12-09 queued", "2026-12-10 queued", "2026-12-11 queued"]);
    daily.stop();
    expect(time.armedAt()).toBeUndefined();
  });

  test("a day file that does not parse names no day, and is written over once the day is sent", () => {
    const dir = stateDir();
    const sent: string[] = [];
    const daily = (now: number) =>
      new DailyActive({
        stateDir: dir,
        now: () => now,
        timer: () => () => {},
        send: (day) => {
          sent.push(day);
          return { kind: "queued", id: day };
        },
        log: () => {},
      });
    daily(DEC_9).tick();
    writeFileSync(join(dir, "telemetry", DAILY_ACTIVE_FILE), "{not json");
    daily(DEC_9).tick();
    daily(DEC_9).tick();
    expect(sent).toEqual(["2026-12-09", "2026-12-09"]);
  });
});

describe("a started host's telemetry", () => {
  test("the launch mode comes from the bundle flag, a terminal, then the service manager's marks", () => {
    expect(launchModeOf({ DORITERM_BUNDLED_HOST: "1", INVOCATION_ID: "x" }, true)).toBe("bundled");
    expect(launchModeOf({ INVOCATION_ID: "x" }, true)).toBe("cli");
    expect(launchModeOf({ INVOCATION_ID: "0f3c" }, false)).toBe("service");
    expect(launchModeOf({ XPC_SERVICE_NAME: "dev.omo.doriface-host" }, false)).toBe("service");
    expect(launchModeOf({ XPC_SERVICE_NAME: "0" }, false)).toBe("standalone");
    expect(launchModeOf({}, false)).toBe("standalone");
  });

  test("host_started, the day's daily_active and host_usage_day are queued and flushed; consent later ticks the day", () => {
    const dir = stateDir();
    const time = virtualTime(DEC_9);
    const surface = new HostTelemetrySurface({ stateDir: dir, env: {}, featureEnabled: true, now: time.now });
    let flushes = 0;
    const flush = (): void => void flushes++;
    const usage = new HostUsageDay({
      stateDir: dir,
      now: time.now,
      preferencesChangedAt: () => surface.preferencesChangedAt(),
      send: (day) => events.hostUsageDay(day),
      log: () => {},
    });
    const events = new HostEvents(surface, flush, usage);
    const telemetry = { surface, events, flush, usage };
    let uplink: ((phase: "answered") => void) | undefined;
    const queued = () => new DiskTelemetryQueue(dir).peekBatch(100).map((r) => [r.eventName, r.attributes]);
    const stop = startHostTelemetry(telemetry, {
      stateDir: dir,
      env: { INVOCATION_ID: "unit" },
      stdinIsTty: false,
      uplink: {
        watch: (listener) => {
          uplink = listener;
          return () => (uplink = undefined);
        },
      },
      facts: () => ({ meshMembers: 3, pairedDevices: 2 }),
      log: () => {},
      now: time.now,
      timer: time.timer,
    });
    // Before consent nothing is kept: no host_started waits for a later consent, and nothing is counted.
    events.usage.count("terminals_started");
    expect(queued()).toEqual([]);
    surface.setPreferences({ consent: "accepted", analyticsEnabled: true, crashReportingEnabled: false });
    uplink?.("answered");
    events.usage.count("terminals_started");
    time.advanceTo(Date.UTC(2026, 11, 10, 0, 1));
    const sent = queued();
    expect(sent.slice(0, 1)).toEqual([
      [
        "omo.doriterm_daily_active",
        expect.objectContaining({ "omo.day_utc": "2026-12-09", "omo.mesh_member_count": 3 }),
      ],
    ]);
    // Both are due at midnight; which goes first is the timers' order, not the test's.
    expect(sent.slice(1)).toEqual(
      expect.arrayContaining([
        ["omo.doriterm_daily_active", expect.objectContaining({ "omo.day_utc": "2026-12-10" })],
        [
          "omo.doriterm_host_usage_day",
          expect.objectContaining({
            "omo.day_utc": "2026-12-09",
            "omo.uptime_minutes": 105,
            "omo.terminals_started_count": 1,
          }),
        ],
      ]),
    );
    expect(sent).toHaveLength(3);
    expect(flushes).toBe(4);
    stop();
    expect(time.armedAt()).toBeUndefined();
    expect(uplink).toBeUndefined();

    // A restart the same day goes on with the day it kept: nothing is sent for it yet.
    const restarted = startHostTelemetry(telemetry, {
      stateDir: dir,
      env: { INVOCATION_ID: "unit" },
      stdinIsTty: false,
      facts: () => ({ meshMembers: undefined, pairedDevices: 2 }),
      log: () => {},
      now: time.now,
      timer: time.timer,
      servicePersistent: () => true,
    });
    expect(queued().slice(3)).toEqual([
      [
        "omo.doriterm_host_started",
        expect.objectContaining({
          "omo.launch_mode": "service",
          "omo.mesh_enabled": false,
          "omo.paired_devices_count": 2,
          "omo.service_persistent": true,
        }),
      ],
    ]);
    restarted();
  });

  test("a forget drops the day's usage counts, on disk and in memory; one that opts out stops the count", async () => {
    const dir = stateDir();
    const time = virtualTime(DEC_9);
    const surface = new HostTelemetrySurface({ stateDir: dir, env: {}, featureEnabled: true, now: time.now });
    surface.setPreferences({ consent: "accepted", analyticsEnabled: true, crashReportingEnabled: false });
    const sent: HostUsageSummary[] = [];
    const usage = new HostUsageDay({
      stateDir: dir,
      now: time.now,
      preferencesChangedAt: () => surface.preferencesChangedAt(),
      send: (day) => {
        sent.push(day);
        return { kind: "queued", id: day.day };
      },
      log: () => {},
    });
    const events = new HostEvents(surface, () => {}, usage);
    const stop = startHostTelemetry(
      { surface, events, flush: () => {}, usage },
      {
        stateDir: dir,
        env: {},
        stdinIsTty: false,
        facts: () => ({ meshMembers: undefined, pairedDevices: 0 }),
        log: () => {},
        now: time.now,
        timer: time.timer,
        servicePersistent: () => undefined,
      },
    );
    const file = join(dir, "telemetry", USAGE_COUNTS_FILE);
    events.usage.count("terminals_started");
    time.advanceTo(DEC_9 + 5 * 60_000);
    expect(existsSync(file)).toBe(true);
    // A forget that keeps consent (a new install id) starts the day from nothing.
    expect((await surface.forget({ localOnly: true, rotate: true })).kind).toBe("forgotten");
    events.usage.count("agent_tool_calls");
    time.advanceTo(Date.UTC(2026, 11, 10, 0, 1));
    expect(sent.map(({ day, counts }) => [day, counts.terminals_started, counts.agent_tool_calls])).toEqual([
      ["2026-12-09", 0, 1],
    ]);
    // A forget that opts out deletes the count and keeps nothing more.
    await surface.forget({ localOnly: true });
    events.usage.count("terminals_started");
    time.advanceTo(Date.UTC(2026, 11, 11, 0, 1));
    expect(existsSync(file)).toBe(false);
    expect(sent).toHaveLength(1);
    stop();
  });
});
