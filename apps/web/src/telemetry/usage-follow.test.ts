import type { TelemetryAttributes } from "@doriface/telemetry";
import { expect, test } from "bun:test";
import type { HcConnection } from "@doriface/client";
import type { ConnectionState } from "../connection/store.ts";
import type { StorageLike } from "../storage/guarded.ts";
import type { ExclusiveLock } from "./daily-once.ts";
import { type Schedule, USAGE_DAY_KEY, UsageDay } from "./usage-day.ts";
import { followUsage } from "./usage-follow.ts";

/** 2026-12-09T12:00:00Z. */
const NOON = Date.UTC(2026, 11, 9, 12);
const DAY = 86_400_000;
const lock: ExclusiveLock = (_name, run) => run();

function listeners() {
  const set = new Set<() => void>();
  return {
    subscribe: (listener: () => void) => (set.add(listener), () => void set.delete(listener)),
    fire: () => set.forEach((listener) => listener()),
  };
}

function rig() {
  const data = new Map<string, string>();
  const storage: StorageLike = {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
    removeItem: (key) => void data.delete(key),
  };
  const clock = { now: NOON, consent: true };
  const usage = new UsageDay({ storage, allowed: () => clock.consent, now: () => clock.now, lock });
  const consent = listeners();
  const page = { visibilityState: "visible" as DocumentVisibilityState, ...listeners() };
  const store = listeners();
  let state: ConnectionState = { phase: "unconfigured" };
  const timers: (() => void)[] = [];
  const schedule: Schedule = (_ms, run) => (timers.push(run), () => undefined);
  const sent: TelemetryAttributes[] = [];
  const firstSend = Promise.withResolvers<void>();
  let revoked = 0;
  const stop = followUsage({
    usage,
    consent: { allowed: () => clock.consent, subscribe: consent.subscribe },
    send: async (_name, attributes) => {
      sent.push(attributes);
      firstSend.resolve();
      return true;
    },
    connections: {
      get state() {
        return state;
      },
      subscribe: store.subscribe,
      entries: () => [{ target: { hostId: "h1" }, state }],
    },
    page: {
      get visibilityState() {
        return page.visibilityState;
      },
      addEventListener: (_type, listener) => void page.subscribe(listener),
      removeEventListener: () => undefined,
    },
    revoked: () => void (revoked += 1),
    now: () => clock.now,
    schedule,
  });
  const open = (): void => {
    state = { phase: "open", connection: {} as HcConnection, path: "relay" };
    store.fire();
  };
  return { clock, data, consent, page, open, timers, sent, firstSend: firstSend.promise, stop, revoked: () => revoked };
}

test("foreground time with a live session and the machines reached go out with the day, once", async () => {
  const { clock, open, page, timers, sent, firstSend, stop } = rig();
  open();
  clock.now += 30 * 60_000;
  page.visibilityState = "hidden";
  page.fire();
  clock.now += DAY;
  timers.at(-1)?.();
  await firstSend;
  stop();
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({
    "omo.day_utc": "2026-12-09",
    "omo.active_minutes": 30,
    "omo.machines_reached_count": 1,
  });
});

test("consent withdrawn mid-day deletes the counts at once and tells the rest of usage data to go", () => {
  const { clock, consent, data, open, revoked, stop } = rig();
  open();
  clock.now += 5 * 60_000;
  expect(data.has(USAGE_DAY_KEY)).toBe(true);
  clock.consent = false;
  consent.fire();
  stop();
  expect(data.has(USAGE_DAY_KEY)).toBe(false);
  expect(revoked()).toBe(1);
});

test("a session opened before consent counts its foreground time only from the moment consent is given", async () => {
  const { clock, consent, open, page, timers, sent, firstSend, stop } = rig();
  clock.consent = false;
  open();
  clock.now += 30 * 60_000;
  clock.consent = true;
  consent.fire();
  clock.now += 5 * 60_000;
  page.visibilityState = "hidden";
  page.fire();
  clock.now += DAY;
  timers.at(-1)?.();
  await firstSend;
  expect(sent[0]?.["omo.active_minutes"]).toBe(5);
  stop();
});

test("an opt-out in another tab holds here at once: this tab's actions add nothing, and a later day starts from zero", async () => {
  const data = new Map<string, string>();
  const storage: StorageLike = {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
    removeItem: (key) => void data.delete(key),
  };
  const PREFERENCES = "doriface.telemetry.preferences.v1";
  const choose = (accepted: boolean): void =>
    void data.set(
      PREFERENCES,
      JSON.stringify({ consent: accepted ? "accepted" : "declined", analyticsEnabled: accepted }),
    );
  // Each tab's own snapshot still says yes; only the shared choice moves, as the page's client reads it.
  const shared = (): boolean => JSON.parse(data.get(PREFERENCES) ?? "{}").analyticsEnabled === true;
  let now = NOON;
  const tabA = new UsageDay({ storage, allowed: shared, now: () => now, lock });
  const tabB = new UsageDay({ storage, allowed: shared, now: () => now, lock });
  choose(true);
  tabA.add("terminals_opened");

  choose(false);
  tabB.clear();
  tabA.add("terminals_opened");
  choose(true);
  now += DAY;
  const sent: TelemetryAttributes[] = [];
  await tabA.flush(async (attributes) => (sent.push(attributes), true));

  expect(sent).toEqual([]);
});
