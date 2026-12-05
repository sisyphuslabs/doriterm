import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { leavePill, movePill, type PillElement, type PillMove } from "./tab-motion.ts";

// The pill's ownership (review of #3507): PushStack keeps a covered or leaving screen mounted with a bar of the same name,
// and that bar going away late must neither stop the move of the bar in view nor hand on its own dead position.

class Move implements PillMove {
  playState: AnimationPlayState = "running";
  progress = 0;
  cancelled = false;
  readonly effect = { getComputedTiming: (): ComputedEffectTiming => ({ progress: this.progress }) };
  readonly finishers: (() => void)[] = [];
  cancel(): void {
    this.cancelled = true;
    this.playState = "idle";
  }
  addEventListener(_type: "finish", listener: () => void): void {
    this.finishers.push(listener);
  }
  finish(): void {
    this.playState = "finished";
    for (const finisher of this.finishers) finisher();
  }
}

class Pill implements PillElement {
  readonly style = { transform: "", top: "" };
  readonly moves: { readonly keyframes: Keyframe[]; readonly move: Move }[] = [];
  animate(keyframes: Keyframe[]): Move {
    const move = new Move();
    this.moves.push({ keyframes, move });
    return move;
  }
  /** The last move's starting transform. */
  startOfLast(): unknown {
    return this.moves.at(-1)?.keyframes[0]?.["transform"];
  }
}

const at = (x: number) => ({ x, y: 4 });

// reducedMotion() asks the media query; these runs travel.
const saved = { matchMedia: globalThis.matchMedia };
beforeAll(() => Object.assign(globalThis, { matchMedia: () => ({ matches: false }) }));
afterAll(() => Object.assign(globalThis, saved));

describe("the pill's owner", () => {
  test("a bar still mounted under the one in view, going away late, neither stops nor redirects the move in view", () => {
    const under = new Pill();
    movePill("owner-1", under, at(0), false);
    const inView = new Pill();
    movePill("owner-1", inView, at(0), false);
    movePill("owner-1", inView, at(100), true);
    const running = inView.moves[0]?.move;
    if (running === undefined) throw new Error("no move");
    running.progress = 0.5;

    leavePill("owner-1", under);

    expect(running.cancelled).toBe(false);
    movePill("owner-1", inView, at(200), true);
    expect(inView.startOfLast(), "retargeted from where the pill in view is drawn").toBe("translateX(50px)");
  });

  test("a bar that never placed the pill hands nothing on as it goes", () => {
    const owner = new Pill();
    movePill("owner-2", owner, at(120), false);
    leavePill("owner-2", owner);
    const never = new Pill();
    leavePill("owner-2", never);
    const next = new Pill();
    movePill("owner-2", next, at(40), true);
    expect(next.startOfLast(), "carried on from the last owner's place").toBe("translateX(120px)");
  });

  test("an older move finishing late leaves the newer one where it is going", () => {
    const pill = new Pill();
    movePill("owner-3", pill, at(0), false);
    movePill("owner-3", pill, at(100), true);
    const older = pill.moves[0]?.move;
    movePill("owner-3", pill, at(200), true);
    const newer = pill.moves[1]?.move;
    if (older === undefined || newer === undefined) throw new Error("no moves");
    newer.progress = 0.25;
    older.finish();
    movePill("owner-3", pill, at(0), true);
    expect(pill.startOfLast()).toBe(`translateX(${0 + (200 - 0) * 0.25}px)`);
  });
});
