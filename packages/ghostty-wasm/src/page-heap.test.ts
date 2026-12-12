import { expect, test } from "bun:test";
import { type GhosttyCore, loadGhosttyWasm } from "@wterm/ghostty";
import { EnginePool } from "./engine-pool.ts";
import { ghosttyWasmUrl } from "./index.ts";

const COLS = 120;
const ROWS = 40;
const LINES = 2000;

const memoryOf = (core: GhosttyCore): WebAssembly.Memory =>
  (Reflect.get(core, "wasm") as { exports: { memory: WebAssembly.Memory } }).exports.memory;

/** A new truecolor on every line overflows a standard page's styles, so its pages grow past the standard size. */
const truecolor = (seed: number): string =>
  Array.from({ length: LINES }, (_, i) => {
    const n = i + seed * 7919;
    return `\x1b[38;2;${n % 256};${(n * 7) % 256};${(n * 13) % 256}mline ${i}\x1b[0m\r\n`;
  }).join("");

const plain = (seed: number): string => Array.from({ length: LINES }, (_, i) => `plain ${seed} ${i}\r\n`).join("");

function opened(pool: EnginePool, count: number, content: (seed: number) => string): Promise<GhosttyCore[]> {
  return Promise.all(
    Array.from({ length: count }, async (_, seed) => {
      const core = await pool.core({ scrollbackLines: 10_000 });
      core.init(COLS, ROWS);
      core.writeString(content(seed));
      return core;
    }),
  );
}

/** Offset 0 is the newest line of history. */
function scrollbackLine(core: GhosttyCore, offset: number): string {
  let text = "";
  for (let col = 0; col < COLS; col += 1) text += String.fromCodePoint(core.getScrollbackCell(offset, col).char || 32);
  return text.trimEnd();
}

function screenLine(core: GhosttyCore, row: number): string {
  let text = "";
  for (let col = 0; col < COLS; col += 1) text += String.fromCodePoint(core.getCell(row, col).char || 32);
  return text.trimEnd();
}

test("memory freed by terminals with grown pages is reused by the next terminals instead of growing again (#3621)", async () => {
  const pool = new EnginePool(() => loadGhosttyWasm(ghosttyWasmUrl), 64);
  const coloured = await opened(pool, 4, truecolor);
  const [first] = coloured;
  if (first === undefined) throw new Error("no cores");
  const memory = memoryOf(first);
  // A plain terminal keeps the instance alive while the coloured ones close.
  const [keeper] = await opened(pool, 1, plain);
  const afterKeeper = memory.buffer.byteLength;
  for (const core of coloured) core.dispose();

  const reused = await opened(pool, 4, plain);
  expect(memory.buffer.byteLength).toBe(afterKeeper);
  // Pages carved from freed grown pages start clean: every line reads back as written, with no colour left over.
  for (const [seed, core] of reused.entries()) {
    expect(scrollbackLine(core, 0)).toBe(`plain ${seed} ${LINES - ROWS}`);
    expect(screenLine(core, ROWS - 2)).toBe(`plain ${seed} ${LINES - 1}`);
    for (let offset = 0; offset < core.getScrollbackCount(); offset += 1)
      expect(core.getScrollbackCell(offset, 0).fgRgb ?? null).toBeNull();
  }
  for (const core of [...reused, keeper]) core?.dispose();
});
