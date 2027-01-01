import { afterAll, afterEach, beforeEach, expect, jest, test } from "bun:test";
import type { HcConnection } from "@doriface/client";
import type { SecureSession } from "@doriface/crypto";
import { HeldInput, HOLD_MS, type InputSink } from "../terminal/held-input.ts";
import { MachineLines } from "../terminal/machine-lines.ts";
import { typingOf, typingStates } from "../terminal/typing-state.ts";
import type { OpenConnection } from "./connect.ts";
import { wireResume } from "./resume-wiring.ts";
import { UnprovenLinks } from "./wake.ts";
import { endingSession, endLines } from "../terminal/session-link.test-support.ts";

afterAll(endLines);

// #5183: two terminals share one session. Whatever is typed and pasted into them, and however the line breaks, each
// program gets the beginning of it in order, once; and where something is missing, the person is told in that terminal.

beforeEach(() => void jest.useFakeTimers());
afterEach(() => {
  jest.useRealTimers();
  typingStates.keepOf(new Set());
});

/** Lets every answer that is due reach its reader. */
async function settle(ms = 0): Promise<void> {
  jest.advanceTimersByTime(ms);
  // oxlint-disable-next-line no-await-in-loop -- one turn of the queue after the other
  for (let turn = 0; turn < 20; turn += 1) await Promise.resolve();
}

interface Next {
  readonly arrives: number;
  readonly stays: boolean;
  /** Of the records that arrive before a session's end, how many the host still hands to the core; the rest it drops. */
  readonly reach?: number;
}

type Record_ =
  | {
      readonly kind: "input";
      readonly to: number;
      readonly names: readonly number[];
      readonly program: number;
      readonly breaks: number;
    }
  | { readonly kind: "leave"; readonly confirmed: () => void }
  | { readonly kind: "question"; readonly answer: () => void; readonly fail: () => void };

/** A view that was left: until the core confirms, or the stream ends, the page still hears that stream (#5183). */
interface Leaving {
  readonly view: HeldInput;
  readonly program: number;
}

/** One connection after the other to one core, with two terminals; the real wiring carries each session on. */
function shared(id: string) {
  const links = new UnprovenLinks();
  const got: number[][] = [[], []];
  /** The program each terminal runs, and the one the page's stream is for: another one until the page hears of it. */
  const runs = [0, 0];
  const knows = [0, 0];
  let breaks = 0;
  let dials = 0;
  let ended = false;
  /** Typed while the connection was away or not yet proven. */
  const waited = new Set<number>();
  /** Written to a program that had just ended, with no break in between: nobody can tell that from a command that ended it. */
  const unknowable = new Set<number>();
  const settings = { lines: new MachineLines(), machine: () => undefined, dropped: () => undefined };
  let connection = {} as HcConnection;
  let sinks: (InputSink | null)[] = [null, null];
  let records: Record_[] = [];
  /** What the host has, and what of it the core has. */
  let received = 0;
  let taken = 0;
  /** What the core has said, in order, and the page has not read: answers, and programs that ended. */
  let said: { readonly read: () => void; readonly fail?: () => void }[] = [];
  let line: "up" | "away" | "ended" = "ended";
  let detach: ((reason: Error) => void) | undefined;
  let endsAt: ((from: number) => number | null) | undefined;
  /** How the next try to carry the session on goes: how much of what is sent then arrives, and whether the line stays. */
  let next: Next = { arrives: Number.POSITIVE_INFINITY, stays: true };
  let detached = false;
  let closed = false;
  /** The terminals' views; null for one the person has left. */
  const held: (HeldInput | null)[] = [null, null];
  const stops: (() => void)[] = [];
  const leaving = [new Set<Leaving>(), new Set<Leaving>()] as const;
  const view = (nth: 0 | 1): void => {
    const input = new HeldInput(
      links,
      () => connection,
      () => sinks[nth] ?? null,
      { ...settings, typing: typingOf(() => `${id}-${nth}`) },
    );
    held[nth] = input;
    stops[nth] = input.watch();
  };
  /** The host takes `count` more records into its queue. */
  const arrive = (count: number): void => void (received = Math.min(records.length, received + count));
  /** The core takes `count` of the host's queue. */
  const reach = (count: number): void => {
    for (let left = count; left > 0 && taken < received; left -= 1) {
      const record = records[taken];
      taken += 1;
      if (record?.kind === "question") said.push({ read: record.answer, fail: record.fail });
      else if (record?.kind === "leave") said.push({ read: record.confirmed });
      else if (record !== undefined && runs[record.to] === record.program) got[record.to]?.push(...record.names);
    }
  };
  const excuse = (nth: number, program: number | undefined): void => {
    for (const record of records)
      if (record.kind === "input" && record.to === nth && record.program === program)
        if (record.breaks === breaks) for (const name of record.names) if (!waited.has(name)) unknowable.add(name);
  };
  /** The page hears that a terminal's program is lost, and attaches to the one that runs there now. */
  const lose = (nth: 0 | 1): void => {
    for (const left of leaving[nth])
      if (left.program !== runs[nth]) {
        leaving[nth].delete(left);
        excuse(nth, left.program);
        left.view.programLost();
      }
    if (held[nth] === null || knows[nth] === runs[nth]) return;
    sinks[nth] = null;
    excuse(nth, knows[nth]);
    held[nth]?.programLost();
    held[nth]?.lost(held[nth].pending.splice(0), "restarted");
    attach(nth);
  };
  /** Who listens to the frames of the connection. */
  let heard: (() => void) | undefined;
  /** The page reads what the core has said, in the order in which it was said. */
  const listen = (): void => {
    for (let word = said.shift(); word !== undefined; word = said.shift()) {
      heard?.();
      word.read();
    }
  };
  const attach = (nth: number): void => {
    knows[nth] = runs[nth] ?? 0;
    const program = knows[nth];
    const mine = records;
    const sink: InputSink = {
      write: (data) => {
        if (records !== mine || closed || knows[nth] !== program) return false;
        // Letters that waited go out in one write (#5837), each input by a name of its own.
        const names = [...String(data).matchAll(/\d+/g)].map(([name]) => Number(name));
        mine.push({ kind: "input", to: nth, names, program, breaks });
        return true;
      },
    };
    sinks[nth] = sink;
    held[nth]?.drainTo(sink);
  };
  const over = (): void => {
    line = "ended";
    closed = true;
    for (const each of said.splice(0)) each.fail?.();
    for (const record of records.slice(taken)) if (record.kind === "question") record.fail();
    sinks = [null, null];
    for (const each of held) each?.ended();
    for (const each of leaving) {
      for (const left of each) left.view.ended();
      each.clear();
    }
  };
  const open = (): void => {
    const mine: Record_[] = [];
    records = mine;
    received = 0;
    taken = 0;
    said = [];
    line = "up";
    detached = false;
    closed = false;
    connection = {
      raw: { onFrame: (listener: () => void) => ((heard = listener), () => undefined) },
      uploading: false,
      carriedOn: () => undefined,
      call: () =>
        new Promise<void>((resolve, reject) => {
          if (records !== mine || closed) reject(new Error("closed"));
          else mine.push({ kind: "question", answer: resolve, fail: () => reject(new Error("closed")) });
        }),
    } as unknown as HcConnection;
    const secure = {
      get detached() {
        return detached;
      },
      get closed() {
        return closed;
      },
      counters: {
        get sent() {
          return mine.length;
        },
      },
      allowResume: (options: { endsAt: typeof endsAt }) => void (endsAt = options.endsAt),
      onDetached: (listener: typeof detach) => ((detach = listener), () => undefined),
      abandon: over,
      resume: async () => {
        // The close behind the end was a normal one: the host has ended the session for good.
        if (ended) throw Object.assign(new Error("no such session"), { code: 4413 });
        const end = endsAt?.(received) ?? null;
        if (end !== null) {
          ended = true;
          arrive(Math.min(end - received, next.arrives));
          reach(next.reach ?? Number.POSITIVE_INFINITY);
          throw Object.assign(new Error("a record must not be sent any more"), { code: 4413 });
        }
        line = "up";
        detached = false;
        listen();
      },
    } as unknown as SecureSession;
    wireResume(
      {
        connection,
        path: "relay",
        session: { secure, redial: async () => ((dials += 1), { close: () => undefined }) },
      } as unknown as OpenConnection,
      { resuming: () => undefined, links },
    );
    endingSession(connection);
    // A program that restarted meanwhile gets nothing typed for the one before it (use-terminal-attach.ts).
    for (const nth of [0, 1] as const) {
      if (held[nth] === null) continue;
      if (knows[nth] !== runs[nth]) held[nth]?.lost(held[nth].pending.splice(0), "restarted");
      attach(nth);
    }
  };
  view(0);
  view(1);
  open();
  return {
    got,
    held,
    /** `count` records reach the host, and `core` of its queue the core; the page reads what the core says to that. */
    deliver: (count: number, core = Number.POSITIVE_INFINITY) => {
      if (line !== "up") return;
      arrive(count);
      reach(core);
      listen();
    },
    give: (nth: number, name: number, kind: "key" | "paste") => {
      if (held[nth] === null) return false;
      if (line !== "up" || links.has(connection)) waited.add(name);
      held[nth]?.send(`${name} `, kind);
      return true;
    },
    /** The person goes back to the list: the view closes its stream, which the core confirms once it reads that. */
    leaves: (nth: 0 | 1) => {
      const input = held[nth];
      if (input === null || input === undefined) return;
      input.lost(input.pending.splice(0), "left");
      stops[nth]?.();
      held[nth] = null;
      if (sinks[nth] === null) return;
      sinks[nth] = null;
      const left = { view: input, program: knows[nth] ?? 0 };
      leaving[nth].add(left);
      records.push({ kind: "leave", confirmed: () => void leaving[nth].delete(left) });
    },
    returns: (nth: 0 | 1) => {
      if (held[nth] !== null) return;
      view(nth);
      if (line === "up") attach(nth);
    },
    /** The line goes away; the session is carried on as `how` says, once the time for a try has come. */
    breaks: (ms: number, how: Next) => {
      if (line !== "up") return;
      next = how;
      line = "away";
      breaks += 1;
      detached = true;
      const last = detach;
      links.start(connection);
      jest.advanceTimersByTime(ms);
      last?.(new Error("the line went away"));
    },
    over: () => {
      if (closed) return;
      links.settle(connection, false);
      over();
    },
    opens: () => {
      if (closed) open();
    },
    /** A terminal's program is lost and another one starts. The page hears of it with what the core says next. */
    restarts: (nth: 0 | 1) => {
      runs[nth] = (runs[nth] ?? 0) + 1;
      said.push({ read: () => lose(nth) });
    },
    unknowable,
    dials: () => dials,
    holdOf: (nth: number) => typingStates.of(`${id}-${nth}`)?.hold ?? null,
  };
}

test("an old key in one terminal ends the session: input of the other in front of it is in doubt, whatever became of it", async () => {
  for (const [what, arrives, reach, got] of [
    ["the line broke again", 0, 0, []],
    ["the host dropped it as the session ended", 9, 0, []],
    ["it arrived, and nobody can know", 9, 9, [1]],
  ] as const) {
    const one = shared(what);
    one.held[0]?.send("1", "paste");
    one.held[1]?.send("2");
    one.breaks(HOLD_MS + 1_000, { arrives, reach, stays: false });
    // oxlint-disable-next-line no-await-in-loop -- one after the other
    await settle(20);
    expect([what, one.got, one.holdOf(0)?.why, one.holdOf(1)?.why]).toEqual([
      what,
      [[...got], []],
      "unknown",
      "not sent",
    ]);
    expect(one.dials()).toBe(1);
  }
});

test("the host had it in its queue as an old key in the other terminal ended the session: in doubt", async () => {
  const both = shared("queue");
  both.held[0]?.send("1", "paste");
  both.deliver(1, 0);
  both.held[1]?.send("2");
  both.breaks(HOLD_MS + 1_000, { arrives: 9, reach: 0, stays: false });
  await settle(20);
  expect([both.got, both.holdOf(0)?.why]).toEqual([[[], []], "unknown"]);
});

for (const [what, then] of [
  ["the line dies for good", (both: ReturnType<typeof shared>) => both.over()],
  [
    "its program is replaced during a break",
    (both: ReturnType<typeof shared>) => {
      both.restarts(0);
      both.breaks(2_000, { arrives: 9, stays: true });
    },
  ],
] as const)
  test(`a paste into a terminal the person has left, then ${what}: told when it is opened again`, async () => {
    const both = shared(what);
    both.give(0, 1, "paste");
    both.leaves(0);
    then(both);
    await settle();
    both.opens();
    both.deliver(9);
    await settle();
    both.returns(0);
    expect([both.got[0], both.holdOf(0)?.why]).toEqual([[], "unknown"]);
  });

test("a program lost behind the answer to a break: what waited for it is in doubt; long after, nothing is", async () => {
  const late = shared("behind");
  late.breaks(2_000, { arrives: 9, stays: true });
  late.held[0]?.send("1");
  await settle();
  // The question behind the break, and with its answer what waited.
  late.deliver(1);
  await settle();
  late.restarts(0);
  late.deliver(0);
  expect([late.got[0], late.holdOf(0)?.why]).toEqual([[], "unknown"]);

  const calm = shared("calm");
  calm.breaks(2_000, { arrives: 9, stays: true });
  await settle();
  calm.deliver(1);
  await settle(600_000);
  // The command that ends the program: it arrived, and its own answer can no longer come first.
  calm.held[0]?.send("1");
  calm.deliver(1);
  calm.restarts(0);
  calm.deliver(0);
  expect([calm.got[0], calm.holdOf(0)]).toEqual([[1], null]);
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

test("two terminals, keys, pastes and breaks in any order: nothing is missing without a word", async () => {
  for (let seed = 1; seed <= 300; seed += 1) {
    const roll = random(seed);
    const below = (limit: number): number => Math.floor(roll() * limit);
    const both = shared(`s${seed}`);
    const given: number[][] = [[], []];
    const told: boolean[] = [false, false];
    const steps: string[] = [];
    let name = 0;
    const look = (): void => {
      for (const nth of [0, 1]) if (both.holdOf(nth) !== null) told[nth] = true;
    };
    /* oxlint-disable no-await-in-loop -- the steps follow each other */
    for (let step = 0; step < 24; step += 1) {
      const nth = below(2) === 0 ? 0 : 1;
      const action = below(18);
      if (action <= 4) {
        name += 1;
        const open = both.holdOf(nth) === null;
        if (both.give(nth, name, below(3) === 0 ? "paste" : "key") && open) given[nth]?.push(name);
        steps.push(`${nth}:${name}`);
      } else if (action <= 7) {
        const count = 1 + below(6);
        const core = below(2) === 0 ? below(2) : Number.POSITIVE_INFINITY;
        both.deliver(count, core);
        steps.push(`arrive ${count}, ${core} to the core`);
      } else if (action === 15) {
        both.leaves(nth);
        steps.push(`${nth} left`);
      } else if (action >= 16) {
        both.returns(nth);
        steps.push(`${nth} opened`);
      } else if (action === 8 || action >= 13) {
        const ms = [500, 3_000, HOLD_MS + 1, HOLD_MS + 1][below(4)] ?? 0;
        const arrives = below(3) === 0 ? below(2) : Number.POSITIVE_INFINITY;
        const reach = below(2) === 0 ? 0 : Number.POSITIVE_INFINITY;
        both.breaks(ms, { arrives, reach, stays: true });
        steps.push(`away ${ms}, then ${arrives}, ${reach} to the core`);
      } else if (action === 12) {
        both.restarts(nth);
        steps.push(`${nth} restarts`);
      } else if (action === 9) {
        if (below(4) === 0) both.over();
        both.opens();
        steps.push("connection");
      } else {
        const ms = [9, 300, 1_200, HOLD_MS + 1][below(4)] ?? 0;
        await settle(ms);
        steps.push(`${ms} ms`);
      }
      await settle();
      look();
    }
    for (let turn = 0; turn < 6; turn += 1) {
      both.opens();
      both.deliver(Number.POSITIVE_INFINITY);
      await settle(1_500);
    }
    await settle(HOLD_MS + 1_500);
    both.deliver(Number.POSITIVE_INFINITY);
    await settle(20);
    look();
    for (const nth of [0, 1]) {
      const got = both.got[nth] ?? [];
      const what = { seed, nth, steps: steps.join(", "), got, given: given[nth] };
      expect({ ...what, inOrder: got.every((each, at) => at === 0 || each > (got[at - 1] ?? 0)) }).toMatchObject({
        inOrder: true,
      });
      const whole = given[nth]?.every((each) => got.includes(each) || both.unknowable.has(each)) === true;
      expect({ ...what, wholeOrTold: whole || told[nth] === true }).toMatchObject({ wholeOrTold: true });
    }
    /* oxlint-enable no-await-in-loop */
    typingStates.keepOf(new Set());
  }
});
