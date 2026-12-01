import { expect, test } from "bun:test";
import { ghosttyWasmUrl } from "@doriface/ghostty-wasm";
import { GhosttyCore } from "@wterm/ghostty";
import { missedLines, viewHistoryLines } from "./history-backfill.ts";
import { OutputPacer } from "./output-pacer.ts";
import { manualFrames } from "./output-pacer.test-support.ts";

const numbered = (from: number, to: number): string =>
  Array.from({ length: to - from + 1 }, (_, index) => `line-${from + index}\r\n`).join("");

// #2033: the old stream's last output can still wait in the pacer for its frame when the link drops. The reattach reads
// the view's place only once that output is written, or it finds an older place and adds those lines a second time.
test("output still paced when the link drops is in the view's history before its place is read", async () => {
  const grid = await GhosttyCore.load({ wasmPath: ghosttyWasmUrl });
  grid.init(40, 5);
  const view = { bridge: grid } as never;
  const frames = manualFrames();
  const pacer = new OutputPacer((batch) => grid.writeRaw(batch), frames.frame);
  pacer.push(new TextEncoder().encode(numbered(1, 20)));
  frames.nextFrame();
  // Arrived before the drop, its frame not yet run.
  pacer.push(new TextEncoder().encode(numbered(21, 30)));

  pacer.writePending();
  const leftOff = viewHistoryLines(view);
  // The core's history at the reattach, at the view's size: everything printed but the screen (lines 27 to 30 and the
  // empty row under them).
  const core = Array.from({ length: 26 }, (_, index) => `line-${index + 1}`);
  expect(missedLines(leftOff, core)).toEqual([]);
});
