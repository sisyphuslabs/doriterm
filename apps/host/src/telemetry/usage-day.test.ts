import { afterEach, describe, expect, test } from "bun:test";
import type { TrackResult } from "@doriface/telemetry";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type HostUsageSummary, USAGE_COUNTS_FILE } from "./usage-counts.ts";
import { HostUsageDay, SLEEP_GAP_MS } from "./usage-day.ts";
import { virtualTime } from "./virtual-time.test-support.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const DEC_9 = Date.UTC(2026, 11, 9, 22, 15);
const DEC_10 = Date.UTC(2026, 11, 10);
const MINUTE = 60_000;

/** A host's usage day over a state dir, on a clock the test moves; each summary it sends is kept in order. */
function rig(dir = mkdtempSync(join(tmpdir(), "dh-usage-")), time = virtualTime(DEC_9)) {
  dirs.push(dir);
  const sent: HostUsageSummary[] = [];
  const state: { changedAt: number | undefined; answer: TrackResult["kind"] } = {
    changedAt: undefined,
    answer: "queued",
  };
  const usage = new HostUsageDay({
    stateDir: dir,
    now: time.now,
    preferencesChangedAt: () => state.changedAt,
    send: (summary) => {
      sent.push(summary);
      return state.answer === "queued"
        ? { kind: "queued", id: summary.day }
        : { kind: "dropped", reason: "consent_unset" };
    },
    log: (line) => {
      throw new Error(line);
    },
  });
  const file = join(dir, "telemetry", USAGE_COUNTS_FILE);
  return { dir, time, usage, sent, state, file, again: () => rig(dir, time) };
}

const days = (sent: readonly HostUsageSummary[]) => sent.map((summary) => summary.day);

describe("host_usage_day", () => {
  test("counts nothing before consent, counts from it, and sends the day once at its UTC midnight", () => {
    const r = rig();
    const stop = r.usage.start(false, r.time.timer);
    r.usage.count("terminals_started");
    r.usage.deviceConnected("device-a");
    expect(existsSync(r.file)).toBe(false);
    r.usage.consent(true);
    r.usage.count("terminals_started");
    r.usage.count("agent_tool_calls");
    r.usage.deviceConnected("device-a");
    r.usage.deviceConnected("device-a");
    r.usage.deviceConnected("device-b");
    r.usage.agentTerminals(3);
    r.usage.agentTerminals(1);
    r.time.advanceTo(DEC_10 + MINUTE);
    expect(r.sent).toEqual([
      {
        day: "2026-12-09",
        uptimeMinutes: 0,
        agentTerminalsMax: 3,
        devicesConnected: 2,
        counts: expect.objectContaining({ terminals_started: 1, agent_tool_calls: 1, sleep_gaps: 0 }),
      },
    ]);
    // The next day starts with the agents still running as its first maximum.
    r.time.advanceTo(DEC_10 + 24 * 60 * MINUTE + MINUTE);
    expect(days(r.sent)).toEqual(["2026-12-09", "2026-12-10"]);
    expect(r.sent[1]).toMatchObject({ agentTerminalsMax: 1, devicesConnected: 0 });
    stop();
  });

  test("a restart the same day goes on counting it, and a day already sent is never sent again", () => {
    const first = rig();
    const stopFirst = first.usage.start(true, first.time.timer);
    first.usage.count("mesh_runs");
    first.usage.count("mesh_runs");
    first.time.advanceTo(DEC_9 + 10 * MINUTE);
    stopFirst();
    const kept = readFileSync(first.file, "utf8");

    const second = first.again();
    const stopSecond = second.usage.start(true, second.time.timer);
    second.usage.count("mesh_runs");
    second.time.advanceTo(DEC_10 + MINUTE);
    expect(second.sent).toEqual([
      expect.objectContaining({ day: "2026-12-09", counts: expect.objectContaining({ mesh_runs: 3 }) }),
    ]);
    stopSecond();

    // A stop between the day's send and the next day's first write leaves the ended day on disk.
    writeFileSync(second.file, kept);
    const third = second.again();
    third.usage.start(true, third.time.timer)();
    expect(third.sent).toEqual([]);
  });

  test("a day that ended while the host was stopped is sent at its next start; a day it did not run is not", () => {
    const first = rig();
    const stop = first.usage.start(true, first.time.timer);
    first.usage.count("notices_sent");
    stop();
    first.time.sleep(36 * 60 * MINUTE);

    const later = first.again();
    later.usage.start(true, later.time.timer);
    expect(later.sent).toEqual([
      expect.objectContaining({ day: "2026-12-09", counts: expect.objectContaining({ notices_sent: 1 }) }),
    ]);
    later.usage.count("notices_failed");
    later.time.advanceTo(Date.UTC(2026, 11, 12, 0, 1));
    expect(days(later.sent)).toEqual(["2026-12-09", "2026-12-11"]);
    expect(later.sent[1]?.counts).toMatchObject({ notices_sent: 0, notices_failed: 1 });
  });

  test("consent revoked mid-day deletes the day's counts, on disk too; counting starts again from the next consent", () => {
    const r = rig();
    r.usage.start(true, r.time.timer);
    r.usage.count("terminals_started");
    r.time.advanceTo(DEC_9 + 5 * MINUTE);
    expect(existsSync(r.file)).toBe(true);
    r.usage.consent(false);
    expect(existsSync(r.file)).toBe(false);
    r.usage.count("terminals_started");
    r.time.advanceTo(DEC_9 + 10 * MINUTE);
    expect(existsSync(r.file)).toBe(false);
    r.usage.consent(true);
    r.usage.count("agent_tool_sessions");
    r.time.advanceTo(DEC_10 + MINUTE);
    expect(r.sent).toEqual([
      expect.objectContaining({
        day: "2026-12-09",
        counts: expect.objectContaining({ terminals_started: 0, agent_tool_sessions: 1 }),
      }),
    ]);
  });

  test("a day kept from before the preferences last changed is not resumed: analytics may have been off between", () => {
    const first = rig();
    const stop = first.usage.start(true, first.time.timer);
    first.usage.count("terminals_started");
    stop();
    first.time.sleep(MINUTE);
    const later = first.again();
    later.state.changedAt = first.time.now();
    later.usage.start(true, later.time.timer);
    later.time.advanceTo(DEC_10 + MINUTE);
    expect(later.sent).toEqual([
      expect.objectContaining({ counts: expect.objectContaining({ terminals_started: 0 }) }),
    ]);
  });

  test("a day the consent gate drops is not marked as sent, and its counts are not kept for another try", () => {
    const r = rig();
    r.usage.start(true, r.time.timer);
    r.usage.count("terminals_started");
    r.state.answer = "dropped";
    r.time.advanceTo(DEC_10 + MINUTE);
    r.state.answer = "queued";
    r.time.advanceTo(Date.UTC(2026, 11, 11, 0, 1));
    expect(days(r.sent)).toEqual(["2026-12-09", "2026-12-10"]);
    expect(r.sent[1]?.counts.terminals_started).toBe(0);
  });

  test("up time is the time the relay line was up, split at midnight; a drop and return is one reconnect", () => {
    const r = rig(undefined, virtualTime(DEC_10 - 30 * MINUTE));
    r.usage.start(true, r.time.timer);
    r.usage.uplink("connecting");
    r.time.advanceTo(DEC_10 - 20 * MINUTE);
    r.usage.uplink("answered");
    r.time.advanceTo(DEC_10 - 10 * MINUTE);
    r.usage.uplink("waiting");
    r.usage.uplink("connecting");
    r.usage.uplink("waiting");
    r.time.advanceTo(DEC_10 - 5 * MINUTE);
    r.usage.uplink("answered");
    r.time.advanceTo(DEC_10 + 15 * MINUTE);
    r.usage.uplink("stopped");
    r.time.advanceTo(DEC_10 + 24 * 60 * MINUTE + MINUTE);
    expect(r.sent.map(({ day, uptimeMinutes, counts }) => [day, uptimeMinutes, counts.uplink_reconnects])).toEqual([
      ["2026-12-09", 15, 1],
      ["2026-12-10", 15, 0],
    ]);
  });

  test("a sleep past the relay's reap is one sleep gap and no up time; a late tick short of it is neither", () => {
    const r = rig();
    r.usage.start(true, r.time.timer);
    r.usage.uplink("answered");
    // 22:15 to 22:25 up, then a tick 90 s late: still up time.
    r.time.advanceTo(DEC_9 + 10 * MINUTE);
    r.time.sleep(SLEEP_GAP_MS - MINUTE);
    r.time.fire();
    r.time.advanceTo(DEC_9 + 20 * MINUTE);
    // Asleep from 22:35 to 01:35, across midnight: the day before ends at 19.5 minutes up, the gap is the new day's.
    r.time.sleep(3 * 60 * MINUTE);
    r.time.fire();
    r.usage.uplink("waiting");
    r.usage.uplink("answered");
    r.time.advanceTo(Date.UTC(2026, 11, 11, 0, 1));
    const rows = r.sent.map(({ day, uptimeMinutes, counts }) => [
      day,
      uptimeMinutes,
      counts.sleep_gaps,
      counts.uplink_reconnects,
    ]);
    expect(rows).toEqual([
      ["2026-12-09", 19, 0, 0],
      ["2026-12-10", 22 * 60 + 25, 1, 1],
    ]);
  });
});
