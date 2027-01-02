import { afterEach, expect, test } from "bun:test";
import { ghosttyWasmUrl } from "@doriface/ghostty-wasm";
import { GhosttyCore } from "@wterm/ghostty";
import { leftOffOf } from "./history-backfill.ts";
import { leftOffAt } from "./left-off-at.ts";

const opened: GhosttyCore[] = [];
afterEach(() => {
  for (const core of opened.splice(0)) core.dispose();
});
const none = () => Promise.reject(new Error("no memory"));
const load = () => GhosttyCore.load({ wasmPath: ghosttyWasmUrl });
async function grid(cols: number, rows: number, output: string): Promise<GhosttyCore> {
  const core = await load();
  opened.push(core);
  core.init(cols, rows);
  core.writeString(output);
  return core;
}

const numbered = (count: number): string => Array.from({ length: count }, (_, at) => `line ${at}`).join("\r\n");
const OUTPUTS: readonly (readonly [string, string])[] = [
  ["a few lines", `${numbered(3)}\r\n$ `],
  ["a long history", `${numbered(60)}\r\n$ `],
  ["wrapped lines", `${Array.from({ length: 12 }, (_, at) => `${at} ${"wrapped ".repeat(7)}`).join("\r\n")}\r\n$ `],
  ["wide characters that wrap", `${Array.from({ length: 9 }, () => `a${"한글".repeat(14)}`).join("\r\n")}\r\n$ `],
  ["empty rows under the cursor", `${numbered(30)}\u001b[H\u001b[J$ `],
];

test.each(OUTPUTS)("%s: where a view stands at another size is where its resize would put it", async (_, output) => {
  const sizes = [
    [125, 33],
    [125, 6],
    [20, 8],
    [36, 14],
  ] as const;
  await Promise.all(
    sizes.map(async ([cols, rows]) => {
      const view = await grid(36, 8, output);
      const before = leftOffOf({ bridge: view });
      const found = await leftOffAt({ bridge: view }, { cols, rows }, load);
      expect(leftOffOf({ bridge: view })).toEqual(before);
      view.resize(cols, rows);
      expect(found).toEqual(leftOffOf({ bridge: view }));
    }),
  );
});

test("without a grid to work it out on, the view's own place is used", async () => {
  const view = await grid(36, 8, numbered(20));
  expect(await leftOffAt({ bridge: view }, { cols: 90, rows: 20 }, none)).toEqual(leftOffOf({ bridge: view }));
});
