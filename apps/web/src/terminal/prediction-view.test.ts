import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { knownWidth, PredictorView } from "./prediction-view.ts";

describe("knownWidth", () => {
  test.each([
    ["a", 1],
    ["~", 1],
    [" ", 1],
    ["\u{AC00}", 2],
    ["\u{D7A3}", 2],
    ["\u{3131}", 2],
    ["\u{3042}", 2],
    ["\u{6C34}", 2],
    ["\u{FF21}", 2],
  ] as const)("%s takes %d cell(s), as Ghostty's table gives it", (codepoint, cells) => {
    expect(knownWidth(codepoint)).toBe(cells);
  });

  test.each([["\u{E9}"], ["\u{1F600}"], ["\u{0301}"], ["\u{7F}"]])(
    "%s is not known, so the predictor refuses it (P7) and the echo draws it",
    (codepoint) => {
      expect(knownWidth(codepoint)).toBeUndefined();
    },
  );
});

/** A view over one row the host echoes into at its cursor; `echo` writes through the view, as wterm's writes do. */
function viewed() {
  let col = 0;
  const cells = new Map<number, number>();
  const element = {
    scrollHeight: 400,
    clientHeight: 400,
    scrollTop: 0,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  };
  const wt = {
    element,
    bridge: {
      getCursor: () => ({ row: 0, col, visible: true }),
      getCell: (_row: number, at: number) => ({ char: cells.get(at) ?? 0 }),
      getCols: () => 80,
      getRows: () => 24,
      usingAltScreen: () => false,
    },
    write: (data: string) => {
      for (const each of data) cells.set(col++, each.codePointAt(0) ?? 0);
    },
  };
  const view = new PredictorView(wt as never, { linkReady: () => true, mode: () => "always" });
  return { view, echo: (text: string) => wt.write(text) };
}

describe("the frame clock (R3 C1)", () => {
  const clock = { now: 1_000 };
  let frames: FrameRequestCallback[] = [];
  const restore: (() => void)[] = [];

  beforeEach(() => {
    clock.now = 1_000;
    frames = [];
    const raf = globalThis.requestAnimationFrame;
    const caf = globalThis.cancelAnimationFrame;
    globalThis.requestAnimationFrame = (run) => frames.push(run);
    globalThis.cancelAnimationFrame = () => undefined;
    const now = spyOn(performance, "now").mockImplementation(() => clock.now);
    restore.push(() => {
      globalThis.requestAnimationFrame = raf;
      globalThis.cancelAnimationFrame = caf;
      now.mockRestore();
    });
  });

  afterEach(() => {
    for (const undo of restore.splice(0)) undo();
  });

  /** Runs the one frame requested, 16 ms on; false when none was. */
  const frame = (): boolean => {
    const run = frames.shift();
    if (run === undefined) return false;
    expect(frames).toEqual([]);
    clock.now += 16;
    run(clock.now);
    return true;
  };

  test("ticks while a key is outstanding, once more after its echo, and then requests no frame", () => {
    const { view, echo } = viewed();
    view.typed("a");
    for (let each = 0; each < 5; each += 1) expect(frame()).toBe(true);
    echo("a");
    expect(frame()).toBe(true);
    expect(frames).toEqual([]);
    view.dispose();
  });

  test("a key the predictor refuses, with nothing outstanding, ticks one frame", () => {
    const { view } = viewed();
    view.typed("\r");
    expect(frame()).toBe(true);
    expect(frames).toEqual([]);
    view.dispose();
  });

  test("a drawn prediction never echoed stays drawn until its expiry tick, which is the last", () => {
    const { view, echo } = viewed();
    view.typed("a");
    clock.now += 100;
    echo("a");
    view.typed("b");
    const typedAt = clock.now;
    let shown = 0;
    while (view.visible().length > 0) {
      expect(frame()).toBe(true);
      shown = clock.now - typedAt;
    }
    // srtt 100 and rttvar 50 give an RTO of 300 ms, under the one-second floor: the tick at or after 1 s drops it.
    expect(shown).toBeGreaterThanOrEqual(1_000);
    expect(shown).toBeLessThan(1_016);
    expect(frames).toEqual([]);
    view.dispose();
  });
});
