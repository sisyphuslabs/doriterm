import { afterEach, describe, expect, jest, test } from "bun:test";
import type { OpenConnection, OpenOptions } from "./open-connection.ts";
import { hostFailure } from "./host-failure.ts";
import {
  DialBudget,
  DialPlace,
  RELAY_UPGRADES_PER_MINUTE,
  SPARE_DIALS_PER_MINUTE,
  UNREACHED_TURN_MS,
} from "./relay-dial-budget.ts";
import { type ConnectionSettings, DEFAULT_RELAY_URL, DEFAULT_SETTINGS } from "./settings.ts";

// store.ts builds the app's store from localStorage as it loads; bun has none, so an empty one stands in for that load only.
Object.assign(globalThis, { localStorage: { getItem: () => null, setItem: () => undefined } });
const { ConnectionStore } = await import("./store.ts");
Reflect.deleteProperty(globalThis, "localStorage");

afterEach(() => jest.useRealTimers());

const member = (hostId: string): ConnectionSettings => ({
  ...DEFAULT_SETTINGS,
  mode: "relay",
  relayUrl: DEFAULT_RELAY_URL,
  hostId,
  hostKey: `k${hostId}`,
});

/** Lets the store's promise chains run under fake timers. */
async function turns(count = 10): Promise<void> {
  if (count === 0) return;
  await Promise.resolve();
  await turns(count - 1);
}

/** A minute less a step, a quarter second at a time: at 60 s the first upgrades leave the window and may go again. */
async function justUnderAMinute(advance: (ms: number) => void): Promise<void> {
  for (let step = 0; step < 239; step += 1) {
    advance(250);
    // oxlint-disable-next-line no-await-in-loop -- each retry's dial runs before the next one is due
    await turns();
  }
}

describe("the page's relay upgrade budget (#2933 review)", () => {
  test("a dial waits until its sockets fit in the last minute, and a cancelled one gives up at once", async () => {
    let now = 0;
    const budget = new DialBudget(5, () => now);
    await budget.acquire(3);
    expect(budget.waitMs(2)).toBe(0);
    await budget.acquire(2);
    now = 10_000;
    // Full: the dial fits once the 3 spent at 0 s have left the minute.
    expect(budget.waitMs(1)).toBe(50_000);
    const cancelled = new AbortController();
    const waiting = budget.acquire(1, cancelled.signal).then(
      () => "dialed",
      () => "cancelled",
    );
    cancelled.abort(new Error("woke"));
    expect(await waiting).toBe("cancelled");
    now = 60_000;
    expect(budget.waitMs(3)).toBe(0);
  });

  test("three offline machines share it: their fresh-connect dials stay within it, and each still dials", async () => {
    jest.useFakeTimers();
    let now = 0;
    const budget = new DialBudget(RELAY_UPGRADES_PER_MINUTE, () => now);
    const spent = { upgrades: 0 };
    const dialedBy = new Map<string, number>();
    // Each dial costs best-of-3 sockets, as a fresh connect to the release relay does, and the machine is offline.
    const open = async (settings: ConnectionSettings, signal?: AbortSignal): Promise<OpenConnection> => {
      await budget.acquire(3, signal);
      spent.upgrades += 3;
      dialedBy.set(settings.hostId, (dialedBy.get(settings.hostId) ?? 0) + 1);
      throw new Error("the host is offline (4404)");
    };
    const stores = ["a", "b", "c"].map((id) => new ConnectionStore(member(id), open, () => undefined));
    try {
      for (const store of stores) store.start();
      await justUnderAMinute((ms) => {
        now += ms;
        jest.advanceTimersByTime(ms);
      });
      expect(spent.upgrades).toBeLessThanOrEqual(RELAY_UPGRADES_PER_MINUTE);
      expect([...dialedBy.keys()].toSorted()).toEqual(["a", "b", "c"]);
    } finally {
      for (const store of stores) store.stop();
    }
  });

  test("one offline machine never waits on it: its ladder alone spends less than the minute's budget", async () => {
    jest.useFakeTimers();
    let now = 0;
    const budget = new DialBudget(RELAY_UPGRADES_PER_MINUTE, () => now);
    let upgrades = 0;
    let waited = false;
    const open = async (_settings: ConnectionSettings, signal?: AbortSignal): Promise<OpenConnection> => {
      if (budget.waitMs(3) > 0) waited = true;
      await budget.acquire(3, signal);
      upgrades += 3;
      throw new Error("the host is offline (4404)");
    };
    const store = new ConnectionStore(member("a"), open, () => undefined);
    try {
      store.start();
      await justUnderAMinute((ms) => {
        now += ms;
        jest.advanceTimersByTime(ms);
      });
      expect(waited).toBe(false);
      expect(upgrades).toBeLessThanOrEqual(RELAY_UPGRADES_PER_MINUTE);
      expect(upgrades).toBeGreaterThan(0);
    } finally {
      store.stop();
    }
  });
});

const away = (): DialPlace => {
  const place = new DialPlace();
  place.set(false);
  return place;
};

describe("while no dial reaches a relay, one asks for all its machines (#5381)", () => {
  const RELAY = "wss://relay.example";
  /** A page whose last dial to {@link RELAY} never opened. */
  async function unreached() {
    jest.useFakeTimers();
    const budget = new DialBudget(RELAY_UPGRADES_PER_MINUTE);
    await budget.watch(RELAY, Promise.reject(new Error("1006"))).catch(() => undefined);
    const went: string[] = [];
    const dial = (name: string, place: DialPlace, relayUrl = RELAY): void =>
      void budget.acquire(1, undefined, { relayUrl, place }).then(() => went.push(name));
    const after = async (ms: number): Promise<readonly string[]> => {
      jest.advanceTimersByTime(ms);
      await turns();
      return went;
    };
    return { budget, dial, after };
  }

  test("the machine in view goes on, and the others follow the first dial that opens", async () => {
    const { budget, dial, after } = await unreached();
    dial("in view", new DialPlace());
    dial("b", away());
    dial("c", away());
    expect(await after(1_000)).toEqual(["in view"]);
    await budget.watch(RELAY, Promise.resolve("opened"));
    expect(await after(0)).toEqual(["in view", "b", "c"]);
  });

  test("a machine on another relay, or a dial that names none, never waits for it", async () => {
    const { budget, dial, after } = await unreached();
    dial("elsewhere", away(), "wss://own.example");
    expect(await after(0)).toEqual(["elsewhere"]);
    expect(await budget.acquire(1)).toBeUndefined();
  });

  test("a dial the caller gave up says nothing about the relay", async () => {
    jest.useFakeTimers();
    const budget = new DialBudget(RELAY_UPGRADES_PER_MINUTE);
    const woke = new AbortController();
    woke.abort(new Error("woke"));
    await budget.watch(RELAY, Promise.reject(new Error("woke")), woke.signal).catch(() => undefined);
    expect(await budget.acquire(1, undefined, { relayUrl: RELAY, place: away() })).toBeUndefined();
  });

  test("a dial that fails after another has opened says nothing any more", async () => {
    const { budget, dial, after } = await unreached();
    const slow = Promise.withResolvers<string>();
    const failed = budget.watch(RELAY, slow.promise).catch(() => undefined);
    await budget.watch(RELAY, Promise.resolve("opened"));
    slow.reject(new Error("1006"));
    await failed;
    dial("b", away());
    expect(await after(0)).toEqual(["b"]);
  });

  test("a machine that comes into view while it waits dials at once", async () => {
    const { dial, after } = await unreached();
    const place = away();
    dial("b", place);
    dial("c", away());
    expect(await after(1_000)).toEqual([]);
    place.set(true);
    expect(await after(0)).toEqual(["b"]);
  });

  test("a machine in view that never gets through does not take the others' turn", async () => {
    const { budget, dial, after } = await unreached();
    const inView = new DialPlace();
    dial("b", away());
    const fails = async (left: number): Promise<void> => {
      if (left === 0) return;
      await budget.acquire(1, undefined, { relayUrl: RELAY, place: inView });
      await budget.watch(RELAY, Promise.reject(new Error("1006"))).catch(() => undefined);
      await after(UNREACHED_TURN_MS / 4);
      return fails(left - 1);
    };
    await fails(4);
    expect(await after(0)).toEqual(["b"]);
  });

  test("with no machine in view on this relay, one of the others asks every turn, and only one", async () => {
    const { dial, after } = await unreached();
    dial("b", away());
    dial("c", away());
    expect(await after(UNREACHED_TURN_MS - 1)).toEqual([]);
    expect(await after(1)).toHaveLength(1);
    expect(await after(UNREACHED_TURN_MS - 1)).toHaveLength(1);
    expect(await after(1)).toHaveLength(2);
  });
});

test("a connect that runs out while the page waits for its own limit says that there were too many attempts", async () => {
  jest.useFakeTimers();
  const budget = new DialBudget(RELAY_UPGRADES_PER_MINUTE);
  await budget.acquire(RELAY_UPGRADES_PER_MINUTE);
  let limited = true;
  const open = async (
    settings: ConnectionSettings,
    signal?: AbortSignal,
    _deps?: unknown,
    options?: OpenOptions,
  ): Promise<OpenConnection> => {
    if (limited) await budget.acquire(1, signal, { relayUrl: settings.relayUrl, place: options?.place });
    return new Promise(() => undefined);
  };
  const store = new ConnectionStore(member("a"), open, () => undefined);
  const said: string[] = [];
  const stop = store.subscribe(() => {
    if (store.state.phase === "failed") said.push(hostFailure(store.state.error));
  });
  store.start();
  await turns();
  jest.advanceTimersByTime(10_000);
  await turns();
  // The next attempt has its sockets, and the host does not answer it.
  limited = false;
  jest.advanceTimersByTime(60_000);
  await turns();
  jest.advanceTimersByTime(60_000);
  await turns();
  stop();
  store.stop();
  expect(said.slice(0, 2)).toEqual([
    "There were too many attempts in a short time. Wait a minute.",
    "Your host isn't answering. Check that its computer is on and doriface-host is running.",
  ]);
});

describe("dials the page can do without", () => {
  const RELAY = "wss://relay.example";
  const takeAll = (budget: DialBudget): number => {
    let taken = 0;
    while (budget.takeSpare(RELAY)) taken += 1;
    return taken;
  };

  test("there are a few a minute, and a machine's dial never waits for them", async () => {
    let now = 0;
    const budget = new DialBudget(RELAY_UPGRADES_PER_MINUTE, () => now);
    expect(takeAll(budget)).toBe(SPARE_DIALS_PER_MINUTE);
    expect(budget.waitMs(RELAY_UPGRADES_PER_MINUTE)).toBe(0);
    now = 60_000;
    expect(takeAll(budget)).toBe(SPARE_DIALS_PER_MINUTE);
  });

  test("they give way to the machines' dials", async () => {
    const budget = new DialBudget(RELAY_UPGRADES_PER_MINUTE, () => 0);
    await budget.acquire(RELAY_UPGRADES_PER_MINUTE - 2);
    expect(takeAll(budget)).toBe(2);
  });

  test("there are none while no dial reaches the relay", async () => {
    const budget = new DialBudget(RELAY_UPGRADES_PER_MINUTE, () => 0);
    await budget.watch(RELAY, Promise.reject(new Error("1006"))).catch(() => undefined);
    expect(budget.takeSpare(RELAY)).toBe(false);
    expect(budget.takeSpare("wss://own.example")).toBe(true);
  });
});
