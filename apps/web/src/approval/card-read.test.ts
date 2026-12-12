import { describe, expect, test } from "bun:test";
import type { ApprovalCore, ApprovalMark, Terminal } from "@doriface/protocol";
import {
  CLAUDE_AFTER_SCREEN,
  CLAUDE_PROMPT_SCREEN,
} from "../../../../packages/protocol/src/testing/approval-screens.ts";
import { CLAUDE_BLOCKED, terminalAt } from "../../../../packages/protocol/src/testing/approval-terminal.ts";
import type { MirroredScreen } from "../terminal/mirrored-screens.ts";
import { cardState, readKeyOf, watchCard } from "./card-read.ts";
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
function watch(event: Terminal, screen: MirroredScreen | undefined, core: ApprovalCore) {
  let shown: ApprovalMark | undefined;
  let confirmed: Promise<ApprovalMark | undefined> | undefined;
  let read: string | undefined;
  const abort = new AbortController();
  watchCard(core, event, screen, abort.signal, {
    drawn: (mark, confirm) => ((shown = mark), (confirmed = confirm)),
    finished: () => (read = readKeyOf(event)),
  });
  const card = () => cardState(event, shown !== undefined, read);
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
