import { afterAll, afterEach, beforeEach, expect, jest, test } from "bun:test";
import { UnprovenLinks } from "../connection/wake.ts";
import { HeldInput, HOLD_BYTES, HOLD_MS, type InputSink } from "./held-input.ts";
import { endLines, sessionLink } from "./session-link.test-support.ts";
import { MachineLines } from "./machine-lines.ts";
import { typingOf, typingStates } from "./typing-state.ts";

afterAll(endLines);

// #5286: whatever a program gets of what a person typed and pasted has no gap in it: up to the first thing that was not
// sent, and then nothing until they say "Type on". A gap runs the rest of a line without its beginning.

beforeEach(() => void jest.useFakeTimers());
afterEach(() => {
  jest.useRealTimers();
  typingStates.keepOf(new Set());
});

const link = sessionLink();
let terminals = 0;

/** The inputs in one write: letters that waited go out together (#5837), and each name ends with a space. */
const namesOf = (data: string | Uint8Array): number[] =>
  [...String(data).matchAll(/(\d+) /g)].map(([, name]) => Number(name));

/** A terminal that is told each input by a name of its own, so that any gap in what its program got is seen. */
function numbered() {
  const address = `t${(terminals += 1)}`;
  const took: number[] = [];
  /** How many writes the stream still takes before it closes. */
  let room = Number.POSITIVE_INFINITY;
  let open = true;
  const sink: InputSink = {
    write: (data) => {
      if (room <= 0) open = false;
      if (!open) return false;
      room -= 1;
      took.push(...namesOf(data));
      return true;
    },
  };
  const links = new UnprovenLinks();
  const make = (): HeldInput => {
    const made = new HeldInput(
      links,
      () => link,
      () => (open ? sink : null),
      {
        lines: new MachineLines(),
        machine: () => undefined,
        dropped: () => undefined,
        typing: typingOf(() => address),
      },
    );
    made.watch();
    return made;
  };
  let held = make();
  /** Everything given since the person last said "Type on". */
  let given: number[] = [];
  let next = 0;
  const check = (): void => {
    const got = took.filter((name) => given.includes(name));
    expect(got).toEqual(given.slice(0, got.length));
    const waiting = held.pending.length;
    if (got.length + waiting < given.length) expect(held.held).toBe(true);
  };
  return {
    took,
    check,
    get held() {
      return held.held;
    },
    give: (kind: "key" | "paste", bytes = 0) => {
      next += 1;
      given.push(next);
      held.send(`${next} `.padEnd(bytes, "."), kind);
    },
    away: () => links.start(link),
    back: (proven: boolean) => links.settle(link, proven),
    closed: () => {
      open = false;
    },
    reopened: (writes: number) => {
      open = true;
      room = writes;
      held.drainTo(sink);
    },
    unconfirmed: () => held.unconfirmed(),
    /** The view goes away with what waits, as when the person leaves the terminal, and comes back later. */
    left: () => {
      held.lost(held.pending.splice(0), "left");
      held = make();
    },
    typeOn: () => {
      check();
      held.typeOn();
      // What still waits from before goes first; it is judged with what follows it.
      given = held.pending.flatMap(({ data }) => namesOf(data));
    },
  };
}

test("a key that finds no room behind a paste holds the rest of its line", () => {
  const it = numbered();
  it.closed();
  it.give("paste", HOLD_BYTES);
  it.give("key");
  it.give("key");
  it.reopened(Number.POSITIVE_INFINITY);
  expect([it.took, it.held]).toEqual([[], true]);
});

test("a paste that is dropped, for its size or its age, holds what is typed behind it", () => {
  for (const [bytes, wait] of [
    [HOLD_BYTES + 1, 0],
    [10, HOLD_MS + 1],
  ] as const) {
    const it = numbered();
    it.closed();
    it.give("paste", bytes);
    jest.advanceTimersByTime(wait);
    it.give("key");
    it.reopened(Number.POSITIVE_INFINITY);
    expect([it.took, it.held]).toEqual([[], true]);
  }
});

test("a stream that closes while it is handed what waited: the rest waits for the next one, in order", () => {
  const it = numbered();
  it.closed();
  // A paste is a write of its own, so the stream closes between two of them.
  for (let at = 0; at < 4; at += 1) it.give(at % 2 === 0 ? "key" : "paste");
  it.reopened(2);
  it.give("key");
  it.reopened(Number.POSITIVE_INFINITY);
  expect([it.took, it.held]).toEqual([[1, 2, 3, 4, 5], false]);
});

test("a terminal left while something waits is held when it is opened again", () => {
  const it = numbered();
  it.closed();
  it.give("key");
  it.left();
  it.reopened(Number.POSITIVE_INFINITY);
  it.give("key");
  expect([it.took, it.held]).toEqual([[], true]);
});

/** mulberry32: the same steps for the same seed. */
function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}

test("keys, pastes, breaks, refusals and leaving, in any order: no program gets a line with a gap", () => {
  for (let seed = 1; seed <= 3_000; seed += 1) {
    const roll = random(seed);
    const below = (limit: number): number => Math.floor(roll() * limit);
    const it = numbered();
    const steps: string[] = [];
    const act: Record<string, () => void> = {
      key: () => it.give("key"),
      paste: () => it.give("paste", [10, 1_500, HOLD_BYTES, HOLD_BYTES + 1][below(4)]),
      wait: () => void jest.advanceTimersByTime([100, 3_000, HOLD_MS - 1, HOLD_MS + 1][below(4)] ?? 0),
      away: it.away,
      back: () => it.back(below(4) > 0),
      closed: it.closed,
      reopened: () => it.reopened([0, 1, 3, Number.POSITIVE_INFINITY][below(4)] ?? 0),
      unconfirmed: it.unconfirmed,
      left: it.left,
      typeOn: it.typeOn,
    };
    const often = [
      "key",
      "key",
      "key",
      "key",
      "paste",
      "wait",
      "wait",
      "closed",
      "reopened",
      "reopened",
      "away",
      "back",
    ];
    const names = [...often, ...often, "unconfirmed", "left", "typeOn"];
    try {
      for (let step = 0; step < 40; step += 1) {
        const name = names[below(names.length)] ?? "key";
        steps.push(name);
        act[name]?.();
        it.check();
      }
      it.reopened(Number.POSITIVE_INFINITY);
      it.back(true);
      it.check();
    } catch (cause) {
      throw new Error(`seed ${seed}: ${steps.join(" ")}`, { cause });
    }
    typingStates.keepOf(new Set());
  }
});
