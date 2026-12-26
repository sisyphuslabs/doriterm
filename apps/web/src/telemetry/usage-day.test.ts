import type { TelemetryAttributes } from "@doriface/telemetry";
import { validateEvent } from "@doriface/telemetry-schema";
import { describe, expect, test } from "bun:test";
import type { StorageLike } from "../storage/guarded.ts";
import { ActiveTime } from "./active-time.ts";
import type { ExclusiveLock } from "./daily-once.ts";
import { followUsageDays, type Schedule, USAGE_DAY_KEY, UsageDay } from "./usage-day.ts";

function memoryStorage(): StorageLike & { readonly data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
    removeItem: (key) => void data.delete(key),
  };
}

/** One lock for every instance of a test, as the Web Locks API is one for every tab of an origin. */
function sharedLock(): ExclusiveLock {
  let tail = Promise.resolve();
  return (_name, run) => {
    const turn = tail.then(run);
    tail = turn.catch(() => undefined);
    return turn;
  };
}

/** 2026-12-09T23:59:00Z: one minute before the UTC day turns. */
const LATE = Date.UTC(2026, 11, 9, 23, 59);
const DAY = 86_400_000;

function rig(options: { readonly storage?: StorageLike; readonly lock?: ExclusiveLock; consent?: boolean } = {}) {
  const clock = { now: LATE, consent: options.consent ?? true };
  const sent: TelemetryAttributes[] = [];
  const usage = new UsageDay({
    storage: options.storage ?? memoryStorage(),
    allowed: () => clock.consent,
    now: () => clock.now,
    lock: options.lock ?? sharedLock(),
  });
  const send = async (attributes: TelemetryAttributes): Promise<boolean> => {
    sent.push(attributes);
    return true;
  };
  return { clock, sent, usage, flush: () => usage.flush(send) };
}

describe("usage_day", () => {
  test("nothing is counted or stored before consent", async () => {
    const storage = memoryStorage();
    const { clock, usage, flush, sent } = rig({ storage, consent: false });
    usage.add("sessions");
    usage.reach("m1");
    clock.now += DAY;
    await flush();
    expect(storage.data.size).toBe(0);
    expect(sent).toEqual([]);
  });

  test("the day turning while the app runs sends that day once, with every counter, and the schema accepts it", async () => {
    const { clock, usage, sent } = rig();
    const flushes: Promise<void>[] = [];
    const timers: { ms: number; run: () => void }[] = [];
    const schedule: Schedule = (ms, run) => (timers.push({ ms, run }), () => undefined);
    const send = async (attributes: TelemetryAttributes): Promise<boolean> => (sent.push(attributes), true);
    followUsageDays(
      () => (flushes.push(usage.flush(send)), Promise.resolve()),
      () => clock.now,
      schedule,
    );
    usage.add("sessions");
    usage.add("key_bar_presses", 3);
    usage.peak("agent_terminals_max", 4);
    usage.peak("agent_terminals_max", 2);
    usage.reach("m1");
    usage.reach("m1");
    usage.reach("m2");
    expect(timers.map((timer) => timer.ms)).toEqual([60_000]);
    clock.now += 60_000;
    timers[0]?.run();
    await Promise.all(flushes);

    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      "omo.day_utc": "2026-12-09",
      "omo.sessions_count": 1,
      "omo.key_bar_presses_count": 3,
      "omo.agent_terminals_max": 4,
      "omo.machines_reached_count": 2,
      "omo.answers_count": 0,
      "omo.active_minutes": 0,
    });
    const event = validateEvent("omo.doriterm_usage_day", {
      ...sent[0],
      "log.record.uid": "00000000-0000-4000-8000-000000000000",
      "omo.traffic": "test",
    });
    expect(event.ok).toBe(true);
    expect(timers[1]?.ms).toBe(DAY);
  });

  test("a restart or a second tab on the same day never sends the day again", async () => {
    const storage = memoryStorage();
    const lock = sharedLock();
    const first = rig({ storage, lock });
    first.usage.add("splits");
    first.clock.now += DAY;
    const second = rig({ storage, lock });
    second.clock.now = first.clock.now;
    await Promise.all([first.flush(), second.flush()]);
    const restarted = rig({ storage, lock });
    restarted.clock.now = first.clock.now + 1_000;
    await restarted.flush();

    expect([...first.sent, ...second.sent, ...restarted.sent].map((each) => each["omo.day_utc"])).toEqual([
      "2026-12-09",
    ]);
  });

  test("a late write from another tab cannot reopen a day already queued at midnight", async () => {
    const storage = memoryStorage();
    const lock = sharedLock();
    const first = rig({ storage, lock });
    const pending: (() => void)[] = [];
    const other = rig({
      lock,
      storage: {
        ...storage,
        setItem(key, value) {
          pending.push(() => storage.setItem(key, value));
        },
      },
    });
    // The other tab read yesterday's counts before the terminal opened, but its write finishes after the flush.
    other.usage.add("active_ms", 240_000);
    first.usage.add("terminals_opened");
    first.clock.now += 60_000;
    await first.flush();
    expect(pending).toHaveLength(1);
    for (const write of pending) write();
    const restart = rig({ storage, lock });
    restart.clock.now = first.clock.now;
    await restart.flush();
    expect([...first.sent, ...restart.sent].map((day) => day["omo.terminals_opened_count"])).toEqual([1]);
  });

  test("forgetting the install also forgets the date queued by the previous install", async () => {
    const { usage, clock, flush, sent } = rig();
    usage.add("terminals_opened");
    clock.now += 60_000;
    await flush();
    usage.forget();
    clock.now = LATE;
    usage.add("terminals_opened", 2);
    clock.now += 60_000;
    await flush();
    expect(sent.map((day) => day["omo.terminals_opened_count"])).toEqual([1, 2]);
  });

  test("a slower tab crossing midnight cannot replace the new day's counts", async () => {
    const storage = memoryStorage();
    const lock = sharedLock();
    const fast = rig({ storage, lock });
    const slow = rig({ storage, lock });
    fast.usage.add("terminals_opened");
    fast.clock.now += 60_000;
    await fast.flush();
    fast.usage.add("terminals_opened", 2);
    slow.usage.add("active_ms", 60_000);
    fast.clock.now += DAY;
    await fast.flush();
    expect(fast.sent.map((day) => day["omo.terminals_opened_count"])).toEqual([1, 2]);
  });

  test("a day that ended while the app was closed goes out on the next start; today's counts stay for today", async () => {
    const storage = memoryStorage();
    const before = rig({ storage });
    before.usage.add("answers", 2);
    const after = rig({ storage });
    after.clock.now = LATE + 3 * DAY;
    after.usage.add("answers");
    await after.flush();
    await after.flush();

    expect(after.sent.map((each) => [each["omo.day_utc"], each["omo.answers_count"]])).toEqual([["2026-12-09", 2]]);
    after.clock.now += DAY;
    await after.flush();
    expect(after.sent.map((each) => [each["omo.day_utc"], each["omo.answers_count"]])).toEqual([
      ["2026-12-09", 2],
      ["2026-12-12", 1],
    ]);
  });

  test("consent withdrawn mid-day deletes the counts; counting starts over only once it is given again", async () => {
    const storage = memoryStorage();
    const { clock, usage, flush, sent } = rig({ storage });
    usage.add("terminals_opened", 5);
    clock.consent = false;
    usage.clear();
    expect(storage.data.has(USAGE_DAY_KEY)).toBe(false);
    usage.add("terminals_opened");
    clock.consent = true;
    usage.add("terminals_opened");
    clock.now += DAY;
    await flush();

    expect(sent.map((each) => each["omo.terminals_opened_count"])).toEqual([1]);
  });

  test("a send consent or a gate kept out leaves the day to go out later, still once", async () => {
    const { clock, usage } = rig();
    usage.add("sessions");
    clock.now += DAY;
    const answers = [false, true, true];
    const days: unknown[] = [];
    const send = async (attributes: TelemetryAttributes): Promise<boolean> => {
      const queued = answers.shift() ?? true;
      if (queued) days.push(attributes["omo.day_utc"]);
      return queued;
    };
    await usage.flush(send);
    await usage.flush(send);
    await usage.flush(send);
    expect(days).toEqual(["2026-12-09"]);
  });

  test("foreground time is split at UTC midnight and reported in whole minutes", async () => {
    const { clock, usage, flush, sent } = rig();
    const active = new ActiveTime(
      (ms, at) => usage.add("active_ms", ms, at),
      () => clock.now,
    );
    clock.now = LATE - 4 * 60_000;
    active.set(true);
    clock.now = LATE + 3 * 60_000;
    active.checkpoint();
    await flush();
    clock.now += 2 * 60_000;
    active.set(false);
    clock.now += DAY;
    await flush();

    expect(sent.map((each) => [each["omo.day_utc"], each["omo.active_minutes"]])).toEqual([
      ["2026-12-09", 5],
      ["2026-12-10", 4],
    ]);
  });
});
