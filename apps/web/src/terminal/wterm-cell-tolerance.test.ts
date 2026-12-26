import { afterEach, expect, test } from "bun:test";
import { join } from "node:path";
import { swapGlobals, wtermDist } from "./wterm-gpu-fakes.ts";

/**
 * The installed (patched) @wterm/dom measures the cell with hidden probes and writes it to --term-cell-width, which every
 * row reads. A panel moved by a fraction of a CSS pixel lays the same probes out a few millionths of a pixel apart
 * (#4592: 10 → 9.999984741210938 at 184 of 3,931 positions); that must not count as a new font, nor rewrite the
 * variables. Driven through the real _measureCharSize and _observedFit; only the probes' layout is a stand-in.
 */

/** One step of the layout's sub-pixel rounding, 1/65536 px: the 10 px advance read 10 ± this in #4592. */
const ROUNDING = 2 ** -16;

/** What the probes lay out at: the W advance, the block glyph's width and the row's height. */
const layout = { char: 10, block: 10, row: 20 };

function probeEl() {
  const el = {
    className: "",
    textContent: "",
    style: {} as Record<string, string>,
    appendChild: (_child: unknown) => undefined,
    remove: () => undefined,
    getBoundingClientRect: () => {
      if (el.textContent === "W") return { width: layout.char, height: layout.row };
      if (el.textContent === "\u2580") return { width: layout.block, height: layout.row };
      return { width: 0, height: layout.row };
    },
  };
  return el;
}

/** An inline style that keeps its custom properties in order and records every write. */
function inlineStyle(writes: string[]) {
  const values = new Map<string, string>();
  return new Proxy(
    {
      get length() {
        return values.size;
      },
      getPropertyValue: (name: string) => values.get(name) ?? "",
      setProperty: (name: string, value: string) => {
        writes.push(`${name}=${value}`);
        values.set(name, value);
      },
    },
    {
      get(target, key) {
        if (typeof key === "string" && /^\d+$/.test(key)) return [...values.keys()][Number(key)];
        return Reflect.get(target, key);
      },
    },
  );
}

interface Terminal {
  _measureCharSize(withRowHeight?: boolean): { charWidth: number; rowHeight: number } | null;
  _observedFit(entry: { target: object; contentRect: { width: number; height: number } }): void;
  _cellMetrics: object | null;
}

let restore = (): void => {};
afterEach(() => {
  restore();
  Object.assign(layout, { char: 10, block: 10, row: 20 });
});

async function terminal() {
  restore = swapGlobals({ document: { createElement: probeEl } });
  const { WTerm } = (await import(`${join(wtermDist, "wterm.js")}?cell-tolerance`)) as { WTerm: { prototype: object } };
  const writes: string[] = [];
  const element = { style: inlineStyle(writes), appendChild: () => undefined };
  const term = Object.assign(Object.create(WTerm.prototype) as Terminal, {
    element,
    renderer: null,
    _charWidth: 0,
    _rowHeight: 0,
    _cellMetrics: null,
    _probeSize: null,
    _scrolledAway: false,
  });
  return { term, writes };
}

test("an initial measurement a hair under a layout unit snaps to the layout unit (#4666)", async () => {
  layout.char = 10 - ROUNDING;
  layout.block = 10 - ROUNDING;
  const { term, writes } = await terminal();
  expect(term["_measureCharSize"]()).toEqual({ charWidth: 10, rowHeight: 20 });
  expect(writes).toContain("--term-cell-width=10px");
});

test("a measurement a rounding apart from the last keeps the cell and writes no variable (#4592)", async () => {
  const { term, writes } = await terminal();
  expect(term["_measureCharSize"]()).toEqual({ charWidth: 10, rowHeight: 20 });
  const settled = [...writes];
  layout.char = 10 - ROUNDING;
  layout.block = 10 - ROUNDING;
  term["_cellMetrics"] = null;
  expect(term["_measureCharSize"]()).toEqual({ charWidth: 10, rowHeight: 20 });
  layout.char = 10 + ROUNDING;
  layout.block = 10 + ROUNDING;
  term["_cellMetrics"] = null;
  expect(term["_measureCharSize"]()).toEqual({ charWidth: 10, rowHeight: 20 });
  expect(writes).toEqual(settled);
});

test("a real change of the advance or the block glyph still reaches the variables", async () => {
  const { term, writes } = await terminal();
  term["_measureCharSize"]();
  layout.char = 10.2;
  layout.block = 10.2;
  term["_cellMetrics"] = null;
  expect(term["_measureCharSize"]()).toEqual({ charWidth: 10.2, rowHeight: 20 });
  expect(writes).toContain("--term-cell-width=10.2px");
  layout.block = 9.7;
  term["_cellMetrics"] = null;
  term["_measureCharSize"]();
  expect(writes.at(-1)).toBe("--term-block-spacing=0.5px");
});

test("the size probe reported a rounding apart keeps the cached cell; a new size drops it", async () => {
  const { term } = await terminal();
  const probe = {};
  term["_observedFit"]({ target: probe, contentRect: { width: 10, height: 20 } });
  term["_measureCharSize"]();
  const cached = term["_cellMetrics"];
  term["_observedFit"]({ target: probe, contentRect: { width: 10 - ROUNDING, height: 20 } });
  expect(term["_cellMetrics"]).toBe(cached);
  term["_observedFit"]({ target: probe, contentRect: { width: 10.5, height: 20 } });
  expect(term["_cellMetrics"]).toBeNull();
});

test("steps each under the tolerance that add up past it still drop the cached cell, as a smooth zoom does", async () => {
  const { term } = await terminal();
  const probe = {};
  term["_observedFit"]({ target: probe, contentRect: { width: 10, height: 20 } });
  term["_measureCharSize"]();
  const cached = term["_cellMetrics"];
  term["_observedFit"]({ target: probe, contentRect: { width: 10.0006, height: 20 } });
  expect(term["_cellMetrics"]).toBe(cached);
  // 0.0006 past the last report, but 0.0012 past the size the cell was measured at.
  term["_observedFit"]({ target: probe, contentRect: { width: 10.0012, height: 20 } });
  expect(term["_cellMetrics"]).toBeNull();
});

test("a row height a rounding apart keeps the cell and writes no variable; a real one reaches it", async () => {
  const { term, writes } = await terminal();
  term["_measureCharSize"]();
  const settled = [...writes];
  layout.row = 20 + ROUNDING;
  term["_cellMetrics"] = null;
  expect(term["_measureCharSize"]()).toEqual({ charWidth: 10, rowHeight: 20 });
  expect(writes).toEqual(settled);
  layout.row = 21;
  term["_cellMetrics"] = null;
  expect(term["_measureCharSize"]()).toEqual({ charWidth: 10, rowHeight: 21 });
});
