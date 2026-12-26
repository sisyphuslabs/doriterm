import { expect, test } from "bun:test";
import { ghosttyWasmUrl } from "@doriface/ghostty-wasm";
import { GhosttyCore } from "@wterm/ghostty";
import { historyLinesOf } from "./history-backfill.ts";

interface Size {
  readonly cols: number;
  readonly rows: number;
}

/** A line padded to the 40 columns its program draws for, as pi-tui pads a line it gives a background. */
const drawnFor40 = (text: string): string => text.padEnd(40);

/**
 * The lines a grid of `size` holds once `bytes` are written and it is resized to `resized`, soft-wrapped rows joined as
 * a copy and a reflow join them: the screen is scrolled into history and read as repaint-lines.ts reads a paint.
 */
async function linesAfter(size: Size, bytes: string, resized: Size): Promise<string[]> {
  const grid = await GhosttyCore.load({ wasmPath: ghosttyWasmUrl });
  try {
    grid.init(size.cols, size.rows);
    grid.writeString(bytes);
    grid.resize(resized.cols, resized.rows);
    grid.writeString(`\u001b[r\u001b[${resized.rows};1H${"\n".repeat(resized.rows)}`);
    const lines = historyLinesOf(grid, Number.POSITIVE_INFINITY);
    while (lines.at(-1) === "") lines.pop();
    return lines;
  } finally {
    grid.dispose();
  }
}

test("a program still drawing for a wider grid redraws its lines in place without joining them to the rows above", async () => {
  // The pane narrowed to 30 columns while the program still draws for 40. Its next frame goes up two of its own rows and
  // erases and rewrites each line, from rows the narrower grid wrapped.
  const frame = ["one", "two", "three", "four", "five", "six"].map(drawnFor40).join("\r\n");
  const redraw = `\u001b[2A${["four!", "five!", "six!"].map((text) => `\r\u001b[2K${drawnFor40(text)}`).join("\r\n")}`;
  expect(await linesAfter({ cols: 30, rows: 8 }, frame + redraw, { cols: 40, rows: 8 })).toEqual([
    "one",
    "two",
    "three",
    "four",
    "five",
    "four!",
    "five!",
    "six!",
  ]);
});

test("a command line that fills its row keeps its output on a line of its own through a resize", async () => {
  // zsh moves past a full row with a space, a return and an erase of the row it wrapped onto (herdr-core#575).
  const command = "x".repeat(70);
  const bytes = `${command} \r\u001b[K\r\noutput\r\n$ `;
  expect(await linesAfter({ cols: 70, rows: 26 }, bytes, { cols: 53, rows: 24 })).toEqual([command, "", "output", "$"]);
});

test("a screen cleared under a line that began above it leaves that line apart from what is drawn next", async () => {
  // The line's first row is in history when the program clears the screen and draws from its top.
  const bytes = "abcdefghijklmnopq\u001b[2J\u001b[Hfresh";
  expect(await linesAfter({ cols: 8, rows: 2 }, bytes, { cols: 16, rows: 2 })).toEqual(["abcdefgh", "fresh"]);
});
