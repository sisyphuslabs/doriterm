import { afterEach, expect, jest, test } from "bun:test";
import type { HcConnection } from "@doriface/client";
import { DEFAULT_SETTINGS } from "../connection/settings.ts";
import type { ConnectionState } from "../connection/store.ts";
import { TELEMETRY_PREFERENCES_KEY, TELEMETRY_QUEUE_KEY } from "./browser-stores.ts";
import { TELEMETRY_RUNTIME_FLAG } from "./feature-flag.ts";
import type * as RuntimeModule from "./runtime.ts";

/**
 * Tabs of one origin, each running its own copy of the app's telemetry runtime (runtime.ts) over one shared
 * localStorage. A write in one tab reaches the others as a `storage` event on their window, which the browser
 * delivers later as a task of its own: here when the test delivers it, or never, for a tab that misses it (one frozen
 * in the back/forward cache is not told).
 */

type Runtime = typeof RuntimeModule;

/** 2026-12-09T12:00:00Z. */
const NOON = Date.UTC(2026, 11, 9, 12);
const MIDNIGHT = Date.UTC(2026, 11, 10);
const MINUTE = 60_000;
const GLOBALS = ["localStorage", "window", "fetch", TELEMETRY_RUNTIME_FLAG] as const;

let tag = 0;
let saved: Map<string, PropertyDescriptor | undefined> | undefined;

afterEach(() => {
  jest.clearAllTimers();
  jest.useRealTimers();
  for (const [name, descriptor] of saved ?? []) {
    if (descriptor === undefined) Reflect.deleteProperty(globalThis, name);
    else Object.defineProperty(globalThis, name, descriptor);
  }
  saved = undefined;
});

/** Resolves once this tab has published its next consent change. */
function settled(runtime: Runtime): Promise<void> {
  const heard = Promise.withResolvers<void>();
  const stop = runtime.telemetryConsentStore.subscribe(() => (stop(), heard.resolve()));
  runtime.telemetryConsentStore.refresh().catch(heard.reject);
  return heard.promise;
}

function origin() {
  saved = new Map(GLOBALS.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  jest.useFakeTimers({ now: NOON });
  // Nothing leaves the test: every post is refused, so what was queued stays in the queue to be read.
  Reflect.set(globalThis, "fetch", async () => new Response(null, { status: 503 }));
  Reflect.set(globalThis, TELEMETRY_RUNTIME_FLAG, true);
  const data = new Map<string, string>();
  const windows = new Set<EventTarget>();
  const pending = new Map<EventTarget, Event[]>();
  /** How often each tab has read the shared choice. */
  const choiceReads = new Map<EventTarget, number>();
  const summaries: Record<string, unknown>[] = [];
  let summarySent = Promise.withResolvers<void>();
  /** The browser tells every other tab of a write that changed the value. */
  const wrote = (from: EventTarget, key: string, before: string | null, after: string | null): void => {
    if (before === after) return;
    for (const other of windows) {
      if (other !== from) pending.get(other)?.push(Object.assign(new Event("storage"), { key }));
    }
    if (key !== TELEMETRY_QUEUE_KEY || after === null) return;
    for (const record of JSON.parse(after) as { eventName: string; attributes: Record<string, unknown> }[]) {
      if (record.eventName === "omo.doriterm_usage_day" && !summaries.includes(record.attributes)) {
        summaries.push(record.attributes);
        summarySent.resolve();
      }
    }
  };

  const tab = async (connections: { open: boolean } = { open: false }) => {
    const window = new EventTarget();
    windows.add(window);
    pending.set(window, []);
    const storage = {
      getItem: (key: string) => {
        if (key === TELEMETRY_PREFERENCES_KEY) choiceReads.set(window, (choiceReads.get(window) ?? 0) + 1);
        return data.get(key) ?? null;
      },
      setItem: (key: string, value: string) => {
        const before = data.get(key) ?? null;
        data.set(key, value);
        wrote(window, key, before, value);
      },
      removeItem: (key: string) => {
        const before = data.get(key) ?? null;
        data.delete(key);
        wrote(window, key, before, null);
      },
    };
    Reflect.set(globalThis, "localStorage", storage);
    Reflect.set(globalThis, "window", window);
    tag += 1;
    const runtime = (await import(`./runtime.ts?tab=${tag}`)) as Runtime;
    runtime.startTelemetry();
    let state: ConnectionState = { phase: "unconfigured" };
    const listeners = new Set<() => void>();
    runtime.followConnections({
      settings: DEFAULT_SETTINGS,
      get state() {
        return state;
      },
      subscribe: (listener) => (listeners.add(listener), () => void listeners.delete(listener)),
      entries: () => [{ target: { hostId: "h1" }, state }],
    });
    await settled(runtime);
    const open = (): void => {
      state = { phase: "open", connection: {} as HcConnection, path: "relay" };
      listeners.forEach((listener) => listener());
    };
    if (connections.open) open();
    return { runtime, window, open };
  };

  /** Hands `to` the storage events the other tabs raised so far, and waits for it to publish what they changed. */
  const deliver = async (to: { runtime: Runtime; window: EventTarget }): Promise<void> => {
    const heard = Promise.withResolvers<void>();
    const stop = to.runtime.telemetryConsentStore.subscribe(() => (stop(), heard.resolve()));
    const before = choiceReads.get(to.window) ?? 0;
    for (const event of pending.get(to.window)?.splice(0) ?? []) to.window.dispatchEvent(event);
    // A tab listening re-reads the shared choice as the event arrives; one that is not would wait here forever.
    if ((choiceReads.get(to.window) ?? 0) === before)
      throw new Error("the tab did not re-read the choice on the event");
    await heard.promise;
  };

  /** `to` never hears of the writes so far. */
  const drop = (to: { window: EventTarget }): void => void pending.get(to.window)?.splice(0);

  /** The UTC day turns: the tabs' day timers fire, and the summary of the day that ended is queued. */
  const midnight = async (): Promise<Record<string, unknown>> => {
    summarySent = Promise.withResolvers<void>();
    jest.advanceTimersByTime(MIDNIGHT - Date.now());
    await summarySent.promise;
    return summaries[0] ?? {};
  };

  return { tab, deliver, drop, midnight };
}

const choose = (runtime: Runtime, on: boolean): Promise<void> =>
  runtime.telemetryConsentStore.choose({ usageAnalytics: on, crashReporting: false });

test("a tab that never heard another tab opt out counts nothing meanwhile; after opting in again only new counts go out", async () => {
  const o = origin();
  const a = await o.tab();
  const b = await o.tab();
  await choose(b.runtime, true);
  await o.deliver(a);

  await choose(b.runtime, false);
  o.drop(a);
  // Tab A still holds its snapshot from before the opt-out.
  expect(a.runtime.telemetryConsentStore.snapshot.usageOn).toBe(true);
  a.runtime.trackFeatureUsed("terminal_open");
  await choose(b.runtime, true);
  await o.deliver(a);
  a.runtime.trackFeatureUsed("terminal_split");

  expect(await o.midnight()).toMatchObject({
    "omo.day_utc": "2026-12-09",
    "omo.terminals_opened_count": 0,
    "omo.splits_count": 1,
  });
});

test("another tab's opt-out stops this tab's foreground clock: the time opted out never counts", async () => {
  const o = origin();
  const a = await o.tab({ open: true });
  const b = await o.tab();
  await choose(b.runtime, true);
  await o.deliver(a);

  jest.advanceTimersByTime(10 * MINUTE);
  await choose(b.runtime, false);
  await o.deliver(a);
  // Half an hour opted out, with tab A in front and its session open.
  jest.advanceTimersByTime(30 * MINUTE);
  a.runtime.trackFeatureUsed("terminal_open");
  await choose(b.runtime, true);
  await o.deliver(a);
  jest.advanceTimersByTime(5 * MINUTE);
  a.runtime.trackFeatureUsed("terminal_split");

  expect(await o.midnight()).toMatchObject({
    "omo.day_utc": "2026-12-09",
    "omo.terminals_opened_count": 0,
    "omo.splits_count": 1,
    // From the opt-in again at 12:40 to midnight: not the ten minutes before the opt-out (deleted with the day's
    // counts), nor the half hour opted out.
    "omo.active_minutes": 680,
  });
});

test("a session open before consent is timed from the moment consent is given", async () => {
  const o = origin();
  const a = await o.tab({ open: true });
  jest.advanceTimersByTime(30 * MINUTE);
  await choose(a.runtime, true);

  expect(await o.midnight()).toMatchObject({ "omo.day_utc": "2026-12-09", "omo.active_minutes": 690 });
});
