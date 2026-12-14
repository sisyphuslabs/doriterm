import { describe, expect, test } from "bun:test";
import { FIRST_PAINT_END, FIRST_PAINT_START } from "@doriface/client";
import { ghosttyWasmUrl } from "@doriface/ghostty-wasm";
import { GhosttyCore } from "@wterm/ghostty";
import { backfillBytes, catchUp, historyLinesOf } from "./history-backfill.ts";
import { RepaintLines } from "./repaint-lines.ts";

const COLS = 40;
const ROWS = 5;
const encoder = new TextEncoder();
const load = () => GhosttyCore.load({ wasmPath: ghosttyWasmUrl });

const printed = (from: number, to: number): string =>
  Array.from({ length: to - from + 1 }, (_, index) => `line-${from + index}\r\n`).join("");

async function grid(): Promise<GhosttyCore> {
  const made = await load();
  made.init(COLS, ROWS);
  return made;
}

function screenOf(core: GhosttyCore): string[] {
  return Array.from({ length: core.getRows() }, (_, row) =>
    Array.from({ length: core.getCols() }, (_cell, col) => {
      const cell = core.getCell(row, col);
      return cell.chars ?? (cell.char === 0 ? " " : String.fromCodePoint(cell.char));
    })
      .join("")
      .trimEnd(),
  );
}

/** The core's first paint of `screen`, as hc frames it: its start mark, the rows, the cursor, its end mark. */
const paintOf = (screen: readonly string[], cursorRow: number): Uint8Array =>
  Uint8Array.from([
    ...FIRST_PAINT_START,
    ...encoder.encode(`\u001b[H\u001b[2J${screen.join("\r\n")}\u001b[${cursorRow};3H`),
    ...FIRST_PAINT_END,
  ]);

/** hc's terminal.read of `core` as it is now: at most `lines` of history above its screen. */
const readsOf = (core: GhosttyCore) => ({
  call: async (_method: "terminal.read", params: { readonly lines: number }) => {
    const history = historyLinesOf(core, Number.POSITIVE_INFINITY);
    const above = history.slice(Math.max(0, history.length - params.lines));
    return {
      text: [...above, ...screenOf(core)].join("\n"),
      complete: params.lines <= history.length,
      how: params.lines === 0 ? "screen" : "history",
    };
  },
});

/**
 * A reattach as use-terminal-attach.ts makes it, the frames in a set order: the view's place is read, the core's first
 * paint is taken, `meanwhile` reaches the core before the history read is answered, and the view is written: its
 * screen cleared, the lines read back, the paint, then the live output after it.
 */
async function reattach(meanwhile: string): Promise<string[]> {
  const view = await grid();
  view.writeString(`${printed(1, 20)}$ `);
  const leftOff = historyLinesOf(view, 440);
  const core = await grid();
  core.writeString(`${printed(1, 30)}$ `);
  const paint = paintOf(screenOf(core), ROWS);
  const repaint = new RepaintLines({ cols: COLS, rows: ROWS }, load);
  repaint.read(Uint8Array.from([...paint, ...encoder.encode(meanwhile)]));
  core.writeString(meanwhile);
  const found = await catchUp(readsOf(core) as never, "t1", leftOff, repaint.lines);
  view.writeString(`\u001b[H\u001b[J${backfillBytes("lines" in found ? found.lines : [], ROWS)}`);
  view.writeRaw(paint);
  view.writeString(meanwhile);
  return [...historyLinesOf(view, Number.POSITIVE_INFINITY), ...screenOf(view)];
}

const numbers = (lines: readonly string[]): number[] =>
  lines.flatMap((line) => {
    const match = /^line-(\d+)$/.exec(line);
    return match === null ? [] : [Number(match[1])];
  });

const oneToThirty = Array.from({ length: 30 }, (_, index) => index + 1);

describe("a reattach's history read and its repaint (#3655)", () => {
  test("output that scrolls the core's screen between the repaint and the read shows each line once", async () => {
    const lines = await reattach("echo back-2\r\nback-2\r\n$ ");
    expect(numbers(lines)).toEqual(oneToThirty);
    expect(lines.filter((line) => line === "back-2")).toHaveLength(1);
  });

  test("with nothing in between, every line the view missed is added once", async () => {
    expect(numbers(await reattach(""))).toEqual(oneToThirty);
  });
});

describe("RepaintLines", () => {
  test("gives the paint's rows, not the live output after its end mark in the same chunk", async () => {
    const repaint = new RepaintLines({ cols: COLS, rows: ROWS }, load);
    const paint = paintOf(["a", "b", "$"], 3);
    expect(repaint.read(paint.subarray(0, -2))).toBeNull();
    const last = Uint8Array.from([...paint.slice(-2), ...encoder.encode("\r\nlive\r\n")]);
    expect(repaint.read(last)).toBe(2);
    expect(await repaint.lines).toEqual(["a", "b", "$"]);
  });

  test("is null for a stream that does not open with a core paint", async () => {
    const repaint = new RepaintLines({ cols: COLS, rows: ROWS }, load);
    repaint.read(encoder.encode("plain output"));
    expect(await repaint.lines).toBeNull();
  });

  test("is null when the stream closes before the paint has ended", async () => {
    const repaint = new RepaintLines({ cols: COLS, rows: ROWS }, load);
    repaint.read(Uint8Array.from(FIRST_PAINT_START));
    repaint.close();
    expect(await repaint.lines).toBeNull();
  });
});
