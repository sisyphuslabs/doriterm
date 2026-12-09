import { afterEach, describe, expect, test } from "bun:test";
import type { TrackResult } from "@doriface/telemetry";
import { DiskTelemetryQueue } from "@doriface/telemetry/node";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DAILY_ACTIVE_FILE, DailyActive, untilNextUtcDay, utcDay } from "./daily-active.ts";
import { HostEvents } from "./host-events.ts";
import { launchModeOf, startHostTelemetry } from "./host-start.ts";
import { HostTelemetrySurface } from "./host-telemetry.ts";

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

/** A clock and a timer the test moves by hand: a UTC day passes without waiting for it. */
function virtualTime(start: number) {
  let now = start;
  let pending: { readonly run: () => void; readonly at: number } | undefined;
  const timer = (run: () => void, ms: number) => {
    const entry = { run, at: now + ms };
    pending = entry;
    return () => {
      if (pending === entry) pending = undefined;
    };
  };
  /** Moves the clock to the armed timer's deadline and runs it. */
  const fire = (): void => {
    const due = pending;
    if (due === undefined) throw new Error("no timer is armed");
    pending = undefined;
    now = due.at;
    due.run();
  };
  return { now: () => now, timer, fire, armedAt: () => pending?.at };
}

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

  test("host_started and the day's daily_active are queued and flushed; consent later ticks the day again", () => {
    const dir = stateDir();
    const surface = new HostTelemetrySurface({ stateDir: dir, env: {}, featureEnabled: true });
    let flushes = 0;
    const flush = (): void => void flushes++;
    const telemetry = { surface, events: new HostEvents(surface, flush), flush };
    const time = virtualTime(DEC_9);
    const queued = () => new DiskTelemetryQueue(dir).peekBatch(100).map((r) => [r.eventName, r.attributes]);
    const stop = startHostTelemetry(telemetry, {
      stateDir: dir,
      env: { INVOCATION_ID: "unit" },
      stdinIsTty: false,
      facts: () => ({ meshMembers: 3, pairedDevices: 2 }),
      log: () => {},
      now: time.now,
      timer: time.timer,
    });
    // Before consent nothing is kept: no host_started waits for a later consent.
    expect(queued()).toEqual([]);
    surface.setPreferences({ consent: "accepted", analyticsEnabled: true, crashReportingEnabled: false });
    time.fire();
    expect(queued()).toEqual([
      [
        "omo.doriterm_daily_active",
        expect.objectContaining({ "omo.day_utc": "2026-12-09", "omo.mesh_member_count": 3 }),
      ],
      ["omo.doriterm_daily_active", expect.objectContaining({ "omo.day_utc": "2026-12-10" })],
    ]);
    expect(flushes).toBe(3);
    stop();
    expect(time.armedAt()).toBeUndefined();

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
    expect(queued().slice(2)).toEqual([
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
});
