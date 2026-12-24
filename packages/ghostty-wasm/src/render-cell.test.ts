import { expect, test } from "bun:test";
import { GhosttyCore, loadGhosttyWasm } from "@wterm/ghostty";
import { ghosttyWasmUrl } from "./index.ts";

// Use the same fallback as the renderer when the core only supports mutable reads.
function render(core: GhosttyCore, row: number, col: number, history = false) {
  return (
    core.getRenderCell?.(row, col, history) ?? (history ? core.getScrollbackCell(row, col) : core.getCell(row, col))
  );
}

const blank = { char: 32, fg: 256, bg: 256, flags: 0, width: 1 };

function checkBlank(core: GhosttyCore, sibling: GhosttyCore, row: number, col: number, history = false) {
  const read = () => (history ? core.getScrollbackCell(row, col) : core.getCell(row, col));
  const snapshot = read();
  const held = render(core, row, col, history);
  expect(snapshot).toStrictEqual(blank);
  expect(Object.isFrozen(snapshot)).toBe(false);
  try {
    snapshot.char = 88;
    snapshot.chars = "X";
    expect(snapshot.char).toBe(88);
    expect(snapshot.chars).toBe("X");
    expect(sibling.getCell(1, 7)).toStrictEqual(blank);
    expect(sibling.getScrollbackCell(0, 0)).toStrictEqual(blank);
    expect(render(sibling, 1, 7)).toBe(held);
    expect(read()).toStrictEqual(blank);
    expect(read()).not.toBe(snapshot);
    expect(held).toStrictEqual(blank);
    expect(Object.isFrozen(held)).toBe(true);
    expect(render(core, row, col, history)).toBe(held);
  } finally {
    snapshot.char = 32;
    delete snapshot.chars;
  }
}

test("writes to empty or missing cells cannot escape a public snapshot (#4570)", async () => {
  const wasm = await loadGhosttyWasm(ghosttyWasmUrl);
  const core = GhosttyCore.fromWasm(wasm);
  const sibling = GhosttyCore.fromWasm(wasm);
  try {
    sibling.init(8, 2);
    checkBlank(core, sibling, 0, 0);
    core.init(8, 2);
    checkBlank(core, sibling, 0, 0);
    checkBlank(core, sibling, 2, 0);
    checkBlank(core, sibling, 0, 0, true);
    core.writeString("\r\n\r\n");
    expect(core.getScrollbackCount()).toBe(1);
    checkBlank(core, sibling, 0, 8, true);
    const stored = core.getScrollbackCell(0, 0);
    stored.char = 88;
    expect(core.getScrollbackCell(0, 0)).toStrictEqual({ ...blank, underlineStyle: "none" });
    expect(render(core, 0, 0, true)).toStrictEqual({ ...blank, underlineStyle: "none" });
    core.dispose();
    checkBlank(core, sibling, 0, 0);
    checkBlank(core, sibling, 0, 0, true);
  } finally {
    core.dispose();
    sibling.dispose();
  }
});

test("one frozen render value per printable ASCII glyph, without sharing public snapshots (#4565)", async () => {
  const core = await GhosttyCore.load({ wasmPath: ghosttyWasmUrl });
  try {
    const line = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i)).join("");
    core.init(96, 2);
    core.writeString(`${line}\r\n${line}\r\n${line}`);
    for (let col = 0; col < line.length; col++) {
      const cell = render(core, 0, col);
      expect(cell.char).toBe(32 + col);
      expect(Object.isFrozen(cell)).toBe(true);
      expect(render(core, 1, col)).toBe(cell);
      expect(render(core, 0, col, true)).toBe(cell);
      for (const snapshot of [core.getCell(0, col), core.getScrollbackCell(0, col)]) {
        expect(snapshot).toStrictEqual(cell);
        snapshot.char = 0;
        snapshot.chars = "mutated";
      }
      expect(core.getCell(0, col)).toStrictEqual(cell);
      expect(core.getScrollbackCell(0, col)).toStrictEqual(cell);
      expect(cell.char).toBe(32 + col);
      expect(cell.chars).toBeUndefined();
    }
  } finally {
    core.dispose();
  }
});

test("styles, links, graphemes, wrap spacers and wide continuations survive viewport and history reads", async () => {
  const core = await GhosttyCore.load({ wasmPath: ghosttyWasmUrl });
  try {
    core.init(12, 2);
    core.writeString(
      "\x1b[1mA\x1b[0;38;2;1;2;3mA\x1b[0;48;2;4;5;6mA\x1b[0;4:3;58:2::21:32:43mA\x1b[0m" +
        "\x1b]8;id=a;https://example.org/x\x1b\\A\x1b]8;;\x1b\\A\u0301漢🐈A漢",
    );
    const cells = Array.from({ length: 12 }, (_, col) => core.getCell(0, col));
    expect(cells[0]?.flags).toBe(1);
    expect(cells[1]?.fgRgb).toBe(0x010203);
    expect(cells[2]?.bgRgb).toBe(0x040506);
    expect(cells[3]).toMatchObject({ underlineStyle: "curly", underlineRgb: 0x15202b });
    expect(cells[4]).toMatchObject({ linkId: "a", linkUri: "https://example.org/x" });
    expect(cells[5]?.chars).toBe("A\u0301");
    expect(cells.slice(6, 10).map((cell) => cell.width)).toEqual([2, 0, 2, 0]);
    expect(cells[11]?.spacerHead).toBe(true);
    const retained = cells.map((_, col) => render(core, 0, col));
    core.writeString("\r\n");
    expect(core.getScrollbackCount()).toBe(1);
    for (const [col, cell] of cells.entries()) {
      const snapshot = core.getScrollbackCell(0, col);
      snapshot.width = 1;
      snapshot.flags = 0;
      expect(core.getScrollbackCell(0, col)).toStrictEqual(cell);
      expect(render(core, 0, col, true)).toStrictEqual(cell);
      expect(retained[col]).toStrictEqual(cell);
    }
  } finally {
    core.dispose();
  }
});

test("render values follow fresh rows across writes, memory growth, resize and discarded history", async () => {
  const wasm = await loadGhosttyWasm(ghosttyWasmUrl);
  const core = GhosttyCore.fromWasm(wasm, { scrollbackLines: 3 });
  const sibling = GhosttyCore.fromWasm(wasm);
  try {
    core.init(50, 3);
    core.writeString("A\r\nB\r\nC\r\nD");
    const old = render(core, 0, 0, true);
    expect(old.char).toBe(65);
    expect(render(core, 0, 0).char).toBe(66);
    sibling.init(50, 3);
    sibling.writeString("F");
    wasm.exports.memory.grow(1);
    expect(render(sibling, 0, 0).char).toBe(70);
    expect(render(core, 0, 0).char).toBe(66);
    expect(render(core, 0, 0, true).char).toBe(65);
    core.writeString("X\r\n".repeat(6000));
    expect(core.getScrollbackDiscardedCount()).toBeGreaterThan(0);
    expect(render(core, 0, 0, true).char).toBe(88);
    core.resize(27, 5);
    expect(render(core, 0, 0, true)).toStrictEqual(core.getScrollbackCell(0, 0));
    expect(render(core, 0, 0)).toStrictEqual(core.getCell(0, 0));
    core.writeString("\x1b[3J");
    expect(core.getScrollbackCount()).toBe(0);
    expect(render(core, 0, 0, true)).toStrictEqual(core.getScrollbackCell(0, 0));
    expect(old.char).toBe(65);
  } finally {
    sibling.dispose();
    core.dispose();
  }
});

test("legacy 16-byte cells do not gain V2 underline fields", async () => {
  const wasm = await loadGhosttyWasm(ghosttyWasmUrl);
  const exports = { ...wasm.exports };
  delete exports.get_viewport_v2;
  delete exports.get_scrollback_line_v2;
  const core = GhosttyCore.fromWasm({ ...wasm, exports });
  const sibling = GhosttyCore.fromWasm(wasm);
  try {
    sibling.init(8, 2);
    core.init(8, 2);
    checkBlank(core, sibling, 0, 0);
    core.writeString("A\r\nB\r\nC");
    expect(render(core, 0, 0)).toStrictEqual({ char: 66, width: 1, flags: 0, fg: 256, bg: 256 });
    expect(render(core, 0, 0, true)).toStrictEqual({ char: 65, width: 1, flags: 0, fg: 256, bg: 256 });
  } finally {
    core.dispose();
    sibling.dispose();
  }
});
