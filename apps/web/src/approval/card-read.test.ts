import { readFileSync } from "node:fs";
import { describe, expect, test } from "bun:test";
import type { ApprovalCore, ApprovalMark, Terminal } from "@doriface/protocol";
import {
  CLAUDE_AFTER_SCREEN,
  CLAUDE_PROMPT_SCREEN,
} from "../../../../packages/protocol/src/testing/approval-screens.ts";
import { CLAUDE_BLOCKED, terminalAt } from "../../../../packages/protocol/src/testing/approval-terminal.ts";
import { longPermission, onScreen, steps } from "../../../../packages/protocol/src/testing/long-prompt.ts";
import type { MirroredScreen } from "../terminal/mirrored-screens.ts";
import { cardState, CORE_READ_GAP_MS, type Pause, readKeyOf, watchCard } from "./card-read.ts";
import { waitsOnKeys } from "./waiting-keys.ts";

/** The page's copy of a terminal's screen, written by hand: `write` lands output, `hold` keeps output unwritten. */
function mirror(text: string) {
  let shown = text;
  let held: PromiseWithResolvers<void> | undefined;
  const written = new Set<() => void>();
  const screen: MirroredScreen = {
    text: () => shown,
    cursorRow: () => undefined,
    idle: () => held?.promise ?? Promise.resolve(),
    onWritten: (listener) => {
      written.add(listener);
      return () => written.delete(listener);
    },
  };
  return {
    screen,
    hold: () => (held = Promise.withResolvers()),
    write: (next: string) => {
      shown = next;
      held?.resolve();
      held = undefined;
      for (const listener of written) listener();
    },
  };
}

/** An hc core showing `screen`, counting every call the card makes to it. */
function coreShowing(terminal: Terminal, screen: string) {
  const calls: string[] = [];
  const core = {
    terminal: async () => (calls.push("terminal.get"), terminal),
    screen: async () => (calls.push("terminal.read"), screen),
  } as unknown as ApprovalCore;
  return { core, calls };
}

/** One wait's card as useApproval keeps it, from what the page's terminal shows and the core's own reads. */
function watch(event: Terminal, screen: MirroredScreen | undefined, core: ApprovalCore, wait?: Pause) {
  let shown: ApprovalMark | undefined;
  let confirmed: Promise<ApprovalMark | undefined> | undefined;
  let read: string | undefined;
  let part = false;
  const abort = new AbortController();
  watchCard(
    core,
    event,
    screen,
    abort.signal,
    {
      drawn: (mark, confirm) => ((shown = mark), (part = false), (confirmed = confirm)),
      part: () => ((shown = undefined), (part = true)),
      finished: () => (read = readKeyOf(event)),
    },
    wait,
  );
  const card = () => (part ? "part" : cardState(event, shown !== undefined, read));
  return {
    card,
    strip: () => waitsOnKeys(event, card()),
    shown: () => shown,
    confirmed: () => confirmed,
    stop: () => abort.abort(),
  };
}

const settled = () => new Promise<void>((resolve) => setImmediate(resolve));

// hc's status event carries no status_ms: the page's terminal has none until a terminal.get.
const { status_ms: _, ...event } = terminalAt("t3", CLAUDE_BLOCKED, { turn: 1 });
const fromCore = terminalAt("t3", CLAUDE_BLOCKED, { turn: 1, statusMs: 1000 });

describe("the card is read from the page's own copy of the screen, as output lands (#3269)", () => {
  test("no dialog on screen: the strip at once, with no read of the core and no wait", async () => {
    const { core, calls } = coreShowing(fromCore, CLAUDE_AFTER_SCREEN);
    const { card, strip } = watch(event, mirror(CLAUDE_AFTER_SCREEN).screen, core);
    await settled();
    expect([card(), strip()]).toEqual(["none", true]);
    expect(calls).toEqual([]);
  });

  test("a dialog on screen: the card at once, then confirmed by one read of the core for the mark it answers", async () => {
    const { core, calls } = coreShowing(fromCore, CLAUDE_PROMPT_SCREEN);
    const { card, strip, shown, confirmed } = watch(event, mirror(CLAUDE_PROMPT_SCREEN).screen, core);
    await settled();
    expect([card(), strip()]).toEqual(["shown", false]);
    expect(shown()?.prompt.question).toBe("Do you want to proceed?");
    expect((await confirmed())?.statusMs).toBe(1000);
    expect(calls.toSorted()).toEqual(["terminal.get", "terminal.read"]);
  });

  test("output still being written as the status lands: decided once it is written, so no strip comes first", async () => {
    const { core } = coreShowing(fromCore, CLAUDE_PROMPT_SCREEN);
    const page = mirror(CLAUDE_AFTER_SCREEN);
    page.hold();
    const { card, strip } = watch(event, page.screen, core);
    await settled();
    expect([card(), strip()]).toEqual(["reading", false]);
    page.write(CLAUDE_PROMPT_SCREEN);
    await settled();
    expect([card(), strip()]).toEqual(["shown", false]);
  });

  test("a dialog drawn after the screen went quiet: the strip, then the card on the write that draws it", async () => {
    const { core } = coreShowing(fromCore, CLAUDE_PROMPT_SCREEN);
    const page = mirror(CLAUDE_AFTER_SCREEN);
    const { card, strip } = watch(event, page.screen, core);
    await settled();
    expect([card(), strip()]).toEqual(["none", true]);
    page.write(CLAUDE_PROMPT_SCREEN);
    await settled();
    expect([card(), strip()]).toEqual(["shown", false]);
  });

  test("a stopped watch reads nothing more", async () => {
    const { core } = coreShowing(fromCore, CLAUDE_PROMPT_SCREEN);
    const page = mirror(CLAUDE_AFTER_SCREEN);
    const { shown, stop } = watch(event, page.screen, core);
    await settled();
    stop();
    page.write(CLAUDE_PROMPT_SCREEN);
    await settled();
    expect(shown()).toBeUndefined();
  });

  test("no copy of the screen on this page yet: one read of the core decides", async () => {
    const { core, calls } = coreShowing(fromCore, CLAUDE_PROMPT_SCREEN);
    const { card, confirmed } = watch(event, undefined, core);
    expect(card()).toBe("reading");
    await settled();
    expect(card()).toBe("shown");
    expect((await confirmed())?.statusMs).toBe(1000);
    expect(calls.toSorted()).toEqual(["terminal.get", "terminal.read"]);
  });

  test("the next turn's wait is read for again", async () => {
    const { core } = coreShowing(fromCore, CLAUDE_AFTER_SCREEN);
    const page = mirror(CLAUDE_AFTER_SCREEN);
    let read: string | undefined;
    watchCard(core, event, page.screen, new AbortController().signal, {
      drawn: () => undefined,
      part: () => undefined,
      finished: () => (read = readKeyOf(event)),
    });
    await settled();
    const next = terminalAt("t3", CLAUDE_BLOCKED, { turn: 2 });
    expect(cardState(next, false, read)).toBe("reading");
  });

  test("an agent whose dialogs this client cannot read has no card coming: the strip shows at once", () => {
    const other = terminalAt("t4", { app: "demo-agent", kind: "permission", state: "blocked" });
    expect(cardState(other, false, undefined)).toBe("none");
    expect(waitsOnKeys(other, cardState(other, false, undefined))).toBe(true);
  });
});

test("an agent without a dialog reader never serializes the grid to look for a card", async () => {
  const other = terminalAt("t4", { app: "demo-agent", kind: "permission", state: "blocked" });
  const { core, calls } = coreShowing(other, "");
  const page = mirror("");
  let reads = 0;
  const probe = watch(
    other,
    {
      ...page.screen,
      text: () => {
        reads += 1;
        return "";
      },
    },
    core,
  );
  await settled();
  page.write("Output during a wait");
  expect(reads).toBe(0);
  expect(calls).toEqual([]);
  expect(probe.strip()).toBe(true);
  probe.stop();
});

const tall = (command: readonly string[], width?: number) => onScreen(longPermission(command, width));
/** The gap between two reads, passed by hand. */
function gaps() {
  const waits: { readonly ms: number; readonly go: () => void }[] = [];
  const wait: Pause = (ms) => new Promise((resolve) => void waits.push({ ms, go: resolve }));
  return { waits, wait };
}

/** A screen of Claude Code as recorded. */
const recorded = (name: string) =>
  readFileSync(`${import.meta.dir}/../../../../packages/protocol/src/testing/claude-screens/${name}`, "utf8");

/** A core whose screen can be redrawn, that counts its reads and can hold its answers. */
function tallCore(first: ReturnType<typeof tall>) {
  let now = first;
  let gate = Promise.resolve();
  const reads: number[] = [];
  const core = {
    terminal: async () => fromCore,
    screen: async (_address: string, history = 0) => {
      reads.push(history);
      await gate;
      return history === 0 ? now.screen : `${now.above}\n${now.screen}`;
    },
  } as unknown as ApprovalCore;
  const hold = () => {
    const held = Promise.withResolvers<void>();
    gate = held.promise;
    return held.resolve;
  };
  return { core, reads, hold, draw: (next: ReturnType<typeof tall>) => void (now = next) };
}

describe("a question taller than this page's screen is read from the core", () => {
  test("no general card while the core is asked, then the card with the whole command", async () => {
    const first = tall(steps(30));
    const { core, hold } = tallCore(first);
    const answer = hold();
    const seen = watch(event, mirror(first.screen).screen, core);
    await settled();
    expect([seen.card(), seen.strip()]).toEqual(["reading", false]);
    answer();
    await settled();
    expect(seen.card()).toBe("shown");
    expect(seen.shown()?.prompt.command.split("\n")).toEqual(steps(30));
  });

  test("drawn anew for a narrower screen, the card follows, and the mark it answers with it", async () => {
    const wide = tall(steps(30), 90);
    const { core, draw } = tallCore(wide);
    const page = mirror(wide.screen);
    const { waits, wait } = gaps();
    const seen = watch(event, page.screen, core, wait);
    await settled();
    const before = seen.shown()?.screen;
    const narrow = tall(steps(30), 36);
    draw(narrow);
    page.write(narrow.screen);
    waits.shift()?.go();
    await settled();
    expect(seen.shown()?.prompt.command.split("\n")).toEqual(steps(30));
    expect(seen.shown()?.screen).not.toBe(before);
    expect((await seen.confirmed())?.screen).toBe(seen.shown()?.screen);
  });

  test("one read at a time, one more after any number of draws, and never sooner than the gap", async () => {
    const first = onScreen([" Do you want to proceed?", "   1. Yes", " Esc to cancel"]);
    const { core, reads, hold } = tallCore(first);
    const answer = hold();
    const page = mirror(first.screen);
    const { waits, wait } = gaps();
    const seen = watch(event, page.screen, core, wait);
    await settled();
    for (let draw = 0; draw < 200; draw += 1) page.write(first.screen);
    await settled();
    expect(reads).toEqual([0]);
    answer();
    await settled();
    expect(reads).toEqual([0, 500]);
    expect(seen.strip()).toBe(true);
    for (let draw = 0; draw < 200; draw += 1) page.write(first.screen);
    await settled();
    expect(reads).toEqual([0, 500]);
    expect(waits.map(({ ms }) => ms)).toEqual([CORE_READ_GAP_MS]);
    waits.shift()?.go();
    await settled();
    expect(reads).toEqual([0, 500, 0, 500]);
    // Nothing was drawn since: nothing more is asked.
    waits.shift()?.go();
    await settled();
    expect(reads).toEqual([0, 500, 0, 500]);
    seen.stop();
  });

  test("drawn again only in part, the card goes and does not come back until the whole is there", async () => {
    const whole = recorded("2.1.356-200x120-bash-30lines-no-phone-yet.txt");
    const cut = recorded("2.1.356-36x23-bash-30lines-question-first.txt");
    const page = mirror(whole);
    const reads: number[] = [];
    const core = {
      terminal: async () => fromCore,
      screen: async (_address: string, history = 0) => (reads.push(history), whole),
    } as unknown as ApprovalCore;
    const seen = watch(event, page.screen, core);
    await settled();
    expect([seen.card(), seen.shown()?.prompt.command.split("\n").length]).toEqual(["shown", 30]);
    const before = reads.length;
    page.write(cut);
    await settled();
    expect([seen.card(), seen.strip(), seen.shown()]).toEqual(["part", true, undefined]);
    // What is left out is on no screen: nothing is asked for it.
    expect(reads).toHaveLength(before);
    page.write(whole);
    await settled();
    expect(seen.card()).toBe("shown");
  });
});

test("a sign-in gets no card with rows, whatever its screen shows: it is answered in the terminal", async () => {
  const status = { ...CLAUDE_BLOCKED, kind: "auth" };
  const { core, calls } = coreShowing(terminalAt("t3", status, { turn: 1, statusMs: 1000 }), CLAUDE_PROMPT_SCREEN);
  const signIn = terminalAt("t3", status, { turn: 1 });
  const seen = watch(signIn, mirror(CLAUDE_PROMPT_SCREEN).screen, core);
  await settled();
  expect([seen.card(), seen.shown(), calls]).toEqual(["none", undefined, []]);
  expect(waitsOnKeys(signIn, "none")).toBe(true);
});
