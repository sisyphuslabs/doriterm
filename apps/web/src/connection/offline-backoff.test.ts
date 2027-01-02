import type { ByteLink } from "@doriface/client";
import { CloseCode, type SecureSession } from "@doriface/crypto";
import { JITTER_FRACTION, RelayCloseError } from "@doriface/relay-client";
import { afterEach, describe, expect, jest, test } from "bun:test";
import type { OpenConnection } from "./open-connection.ts";
import type { PageSight } from "./poll-while-visible.ts";
import {
  BACKGROUND_OFFLINE_BACKOFF_MS,
  BACKOFF_MS,
  HOST_OFFLINE_BACKOFF_MS,
  reconnectDelay,
} from "./reconnect-delay.ts";
import { RESUME_BACKOFF_MS, RESUME_OFFLINE_BACKOFF_MS, SessionResumer } from "./session-resume.ts";
import { turns } from "./session-resume.test-support.ts";
import { type ConnectionSettings, DEFAULT_RELAY_URL, DEFAULT_SETTINGS } from "./settings.ts";
import type { WakeWindow } from "./visibility-watch.ts";
import { silentFrames } from "./silent-frames.test-support.ts";

// store.ts builds the app's store from localStorage as it loads; bun has none, so an empty one stands in for that load.
Object.assign(globalThis, { localStorage: { getItem: () => null, setItem: () => undefined } });
const { ConnectionStore } = await import("./store.ts");
Reflect.deleteProperty(globalThis, "localStorage");

afterEach(() => jest.useRealTimers());

const RELAY: ConnectionSettings = {
  ...DEFAULT_SETTINGS,
  mode: "relay",
  relayUrl: DEFAULT_RELAY_URL,
  hostId: "a".repeat(26),
  hostKey: "k".repeat(43),
};
const unjittered = (): number => 0.5;
const hostOffline = (): Error => new RelayCloseError(CloseCode.HostOffline, "host offline");
const facts = { attempt: 0, hostOffline: true, selected: true, offlineStreak: 1, random: unjittered };
/** The first selected wait after a 4404 (or after another failure, with `offline` false) for a given draw. */
const firstWait = (random: number, offline = true): number =>
  reconnectDelay({ ...facts, hostOffline: offline, random: () => random });

/** A visible page whose window focus a test fires. */
function focusRig() {
  const focus = new Set<() => void>();
  const page: PageSight = { visibilityState: "visible", addEventListener: () => {}, removeEventListener: () => {} };
  const win: WakeWindow = {
    addEventListener: (type, listener) => (type === "focus" ? focus.add(listener) : undefined),
    removeEventListener: (_type, listener) => focus.delete(listener),
  };
  return { sight: { page, win }, focus: () => [...focus].forEach((listener) => listener()) };
}

/** A store dialing a host that answers 4404 until `online()`, and the waits it chose. */
function offlineStore(sight = focusRig().sight) {
  let online = false;
  let dials = 0;
  const delays: number[] = [];
  const connection = {
    ...silentFrames,
    hello: { core: { id: "c0re", name: "" } },
    onClose: () => () => {},
    close: () => {},
  };
  const store = new ConnectionStore(
    RELAY,
    (): Promise<OpenConnection> => {
      dials += 1;
      return online
        ? Promise.resolve({ connection, path: "relay" } as unknown as OpenConnection)
        : Promise.reject(hostOffline());
    },
    () => undefined,
    {},
    undefined,
    sight,
    unjittered,
  );
  store.subscribe(() => {
    if (store.state.phase === "failed" && store.state.retryInMs !== null) delays.push(store.state.retryInMs);
  });
  return { store, delays, dials: () => dials, online: () => void (online = true) };
}

describe("reconnect waits after 4404 (#3584)", () => {
  test("the selected machine walks 5 s -> 60 s, unselected members 30 s -> 120 s; other failures keep the blip ladder", () => {
    const selected = [1, 2, 3, 4, 5, 9].map((offlineStreak) => reconnectDelay({ ...facts, offlineStreak }));
    expect(selected).toEqual([...HOST_OFFLINE_BACKOFF_MS, 60_000]);
    const unselected = [1, 2, 3, 7].map((offlineStreak) =>
      reconnectDelay({ ...facts, selected: false, offlineStreak }),
    );
    expect(unselected).toEqual([...BACKGROUND_OFFLINE_BACKOFF_MS, 120_000]);
    const blips = [0, 1, 3, 7, 20].map((attempt) => reconnectDelay({ ...facts, hostOffline: false, attempt }));
    expect(blips).toEqual([250, 250, 500, 10_000, 10_000]);
    expect(BACKOFF_MS[0]).toBe(250);
  });

  test("an offline wait strays at most the jitter fraction either side of its step; a blip wait never strays", () => {
    const draws = [firstWait(0), firstWait(0.5), firstWait(1)];
    expect(draws).toEqual([5_000 * (1 - JITTER_FRACTION), 5_000, 5_000 * (1 + JITTER_FRACTION)]);
    expect([firstWait(0, false), firstWait(1, false)]).toEqual([250, 250]);
  });

  test("a selected machine that stays offline for an hour is dialed 63 times, not 360", async () => {
    jest.useFakeTimers();
    const { store, delays, dials } = offlineStore();
    store.start();
    await turns();
    for (let clock = 0; clock + (delays.at(-1) ?? 0) <= 3_600_000;) {
      const wait = delays.at(-1) ?? 0;
      clock += wait;
      jest.advanceTimersByTime(wait);
      // oxlint-disable-next-line no-await-in-loop -- each dial settles before the clock moves on
      await turns();
    }
    store.stop();
    expect(delays.slice(0, 6)).toEqual([...HOST_OFFLINE_BACKOFF_MS, 60_000]);
    // Dials at 0, 5, 15, 35, 75 and 135 s, then every 60 s up to the hour.
    expect(dials()).toBe(6 + Math.floor((3_600_000 - 135_000) / 60_000));
  });

  test("focus on a window waiting out an offline host dials at once and starts the ladder over", async () => {
    jest.useFakeTimers();
    const rig = focusRig();
    const { store, delays, dials, online } = offlineStore(rig.sight);
    store.start();
    await turns();
    for (const step of HOST_OFFLINE_BACKOFF_MS.slice(0, 3)) {
      jest.advanceTimersByTime(step);
      // oxlint-disable-next-line no-await-in-loop -- each dial settles before the clock moves on
      await turns();
    }
    expect(delays.at(-1)).toBe(HOST_OFFLINE_BACKOFF_MS[3]);
    const before = dials();
    rig.focus();
    await turns();
    expect(dials()).toBe(before + 1);
    expect(delays.at(-1)).toBe(HOST_OFFLINE_BACKOFF_MS[0]);
    online();
    rig.focus();
    await turns();
    expect(store.state.phase).toBe("open");
    store.stop();
  });
});

/** A detached session whose host stays offline: every redial is closed 4404 by the relay, at the times it was made. */
function offlineSession(now: () => number) {
  const dialedAt: number[] = [];
  const secure = { detached: true, closed: false, abandon: () => {} } as unknown as SecureSession;
  const redial = (): Promise<ByteLink> => {
    dialedAt.push(now());
    return Promise.reject(hostOffline());
  };
  return { session: { secure, redial }, dialedAt };
}

describe("a session resume that meets 4404 (#3584)", () => {
  test("waits 3 s, 5 s, then 10 s between dials, so a 60 s budget costs 9 dials instead of 25", async () => {
    jest.useFakeTimers();
    let now = 0;
    const { session, dialedAt } = offlineSession(() => now);
    const resumer = new SessionResumer(session, { resuming: () => undefined, now: () => now, random: unjittered });
    resumer.start(new Error("dropped"));
    await turns();
    for (let step = 0; step < 1_200 && resumer.active; step += 1) {
      now += 100;
      jest.advanceTimersByTime(100);
      // oxlint-disable-next-line no-await-in-loop -- the resumer's dials settle as the clock moves
      await turns();
    }
    const gaps = dialedAt.slice(1).map((at, index) => at - (dialedAt[index] ?? 0));
    // Dials at 0, 3, 8, 18 ... 68 s: the one after the budget's end gives the session up.
    expect(gaps).toEqual([...RESUME_OFFLINE_BACKOFF_MS, 10_000, 10_000, 10_000, 10_000, 10_000]);
    expect(resumer.active).toBe(false);
    expect(RESUME_BACKOFF_MS.at(-1)).toBe(3_000);
  });

  test("a wake dials at once and starts the offline ladder over", async () => {
    jest.useFakeTimers();
    let now = 0;
    const { session, dialedAt } = offlineSession(() => now);
    const resumer = new SessionResumer(session, { resuming: () => undefined, now: () => now, random: unjittered });
    resumer.start(new Error("dropped"));
    await turns();
    for (const step of RESUME_OFFLINE_BACKOFF_MS.slice(0, 2)) {
      now += step;
      jest.advanceTimersByTime(step);
      // oxlint-disable-next-line no-await-in-loop -- each dial settles before the clock moves on
      await turns();
    }
    expect(dialedAt).toEqual([0, 3_000, 8_000]);
    now += 1_000;
    resumer.now();
    await turns();
    expect(dialedAt.at(-1)).toBe(9_000);
    now += RESUME_OFFLINE_BACKOFF_MS[0];
    jest.advanceTimersByTime(RESUME_OFFLINE_BACKOFF_MS[0]);
    await turns();
    expect(dialedAt.at(-1)).toBe(12_000);
    resumer.stop();
  });
});
