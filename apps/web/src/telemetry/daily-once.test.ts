import { describe, expect, test } from "bun:test";
import type { StorageLike } from "../storage/guarded.ts";
import { DailyOnce, TELEMETRY_DAILY_KEY, utcDay } from "./daily-once.ts";

function memoryStorage(): StorageLike & { readonly data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
    removeItem: (key) => void data.delete(key),
  };
}

/** 2026-12-09T23:59:00Z: one minute before the UTC day turns. */
const LATE = Date.UTC(2026, 11, 9, 23, 59);

describe("DailyOnce", () => {
  test("a queued send marks the UTC day; the same day sends nothing more, the next day sends again", async () => {
    let now = LATE;
    const days: string[] = [];
    const daily = new DailyOnce(memoryStorage(), () => now);
    const send = async (day: string): Promise<boolean> => (days.push(day), true);

    await daily.send("daily_active", send);
    await daily.send("daily_active", send);
    now += 60_000;
    await daily.send("daily_active", send);

    expect(days).toEqual(["2026-12-09", "2026-12-10"]);
  });

  test("a send that was not queued leaves the day open", async () => {
    const results = [false, true, true];
    let sends = 0;
    const daily = new DailyOnce(memoryStorage(), () => LATE);
    const send = async (): Promise<boolean> => results[sends++] ?? true;

    await daily.send("daily_active", send);
    await daily.send("daily_active", send);
    await daily.send("daily_active", send);

    expect(sends).toBe(2);
  });

  test("a second call while the first send is out sends nothing", async () => {
    const answer = Promise.withResolvers<boolean>();
    let sends = 0;
    const daily = new DailyOnce(memoryStorage(), () => LATE);
    const send = (): Promise<boolean> => (sends++, answer.promise);

    const first = daily.send("daily_active", send);
    await daily.send("daily_active", send);
    answer.resolve(true);
    await first;

    expect(sends).toBe(1);
  });

  test("keys are marked apart, in one stored object", async () => {
    const storage = memoryStorage();
    const daily = new DailyOnce(storage, () => LATE);
    await daily.send("feature:dictation", async () => true);
    await daily.send("feature:keys_bar", async () => true);
    expect(JSON.parse(storage.data.get(TELEMETRY_DAILY_KEY) ?? "")).toEqual({
      "feature:dictation": "2026-12-09",
      "feature:keys_bar": "2026-12-09",
    });
  });

  test("clear() and an unreadable mark both open the day again", async () => {
    const storage = memoryStorage();
    let sends = 0;
    const daily = new DailyOnce(storage, () => LATE);
    const send = async (): Promise<boolean> => (sends++, true);

    await daily.send("daily_active", send);
    daily.clear();
    await daily.send("daily_active", send);
    storage.setItem(TELEMETRY_DAILY_KEY, "not json");
    await daily.send("daily_active", send);

    expect(sends).toBe(3);
  });

  test("utcDay spells the UTC date, whatever the local zone", () => {
    expect(utcDay(Date.UTC(2026, 0, 1, 0, 0))).toBe("2026-01-01");
    expect(utcDay(LATE)).toBe("2026-12-09");
  });
});

/** Lets every queued promise callback run. */
const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

/** A lock that runs one holder of a name at a time, in order, as the Web Locks API does; other names run freely. */
function serialLock(): (name: string, run: () => Promise<void>) => Promise<void> {
  const held = new Map<string, Promise<void>>();
  return (name, run) => {
    const next = (held.get(name) ?? Promise.resolve()).then(run);
    held.set(
      name,
      next.catch(() => undefined),
    );
    return next;
  };
}

describe("DailyOnce across tabs", () => {
  test("two tabs sharing one install send the day once: the second waits for the lock and reads the first's mark", async () => {
    const storage = memoryStorage();
    const lock = serialLock();
    const sent: string[] = [];
    let release: ((queued: boolean) => void) | undefined;
    const slowSend = (day: string): Promise<boolean> =>
      new Promise((resolve) => {
        sent.push(day);
        release = resolve;
      });
    const firstTab = new DailyOnce(storage, () => LATE, lock);
    const secondTab = new DailyOnce(storage, () => LATE, lock);

    const first = firstTab.send("daily_active", slowSend);
    const second = secondTab.send("daily_active", slowSend);
    await Promise.resolve();
    release?.(true);
    await Promise.all([first, second]);

    expect(sent).toEqual(["2026-12-09"]);
  });
});

describe("DailyOnce with two keys at once", () => {
  test("two different keys sent at the same moment both keep their mark for the day", async () => {
    const storage = memoryStorage();
    const lock = serialLock();
    const releases: ((queued: boolean) => void)[] = [];
    const slowSend = (): Promise<boolean> => new Promise((resolve) => releases.push(resolve));
    const firstTab = new DailyOnce(storage, () => LATE, lock);
    const secondTab = new DailyOnce(storage, () => LATE, lock);

    const palette = firstTab.send("feature:command_palette", slowSend);
    const split = secondTab.send("feature:terminal_split", slowSend);
    await settle();
    expect(releases).toHaveLength(1);
    releases[0]?.(true);
    await settle();
    expect(releases).toHaveLength(2);
    releases[1]?.(true);
    await Promise.all([palette, split]);

    expect(JSON.parse(storage.getItem(TELEMETRY_DAILY_KEY) ?? "{}")).toEqual({
      "feature:command_palette": "2026-12-09",
      "feature:terminal_split": "2026-12-09",
    });
  });
});
