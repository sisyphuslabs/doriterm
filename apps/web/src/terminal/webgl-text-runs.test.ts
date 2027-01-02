import { afterAll, beforeAll, expect, test } from "bun:test";
import { join } from "node:path";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { wtermDist } from "./wterm-gpu-fakes.ts";

/**
 * While WebGL paints the live rows (or hides the history overscan rows off the viewport), the DOM text of those rows is
 * plain runs: one span of text, split only at links and the cursor, instead of a span per cell or wide glyph (#3664).
 * The row keeps the same text and special cells, so copy, find, selection text and screen readers see what they did,
 * and a DOM selection point's column comes from them rather than from span boxes. Without the canvas path the styled
 * spans are unchanged.
 */

const { Renderer } = (await import(join(wtermDist, "renderer.js"))) as {
  Renderer: new (
    container: Element,
    options?: { renderer?: string },
  ) => Record<string, unknown> & {
    cols: number;
    rows: number;
    rowText: WeakMap<Element, { text: string; specialCells: { col: number; width: number }[] }>;
    columnAtPoint(rowEl: Element, node: Node, offset: number): number | null;
  };
};

const buildRow = (renderer: object, ...args: unknown[]): void => {
  const build = Reflect.get(renderer, "_buildRowContent") as (...params: unknown[]) => void;
  build.apply(renderer, args);
};

beforeAll(() => GlobalRegistrator.register());
afterAll(() => GlobalRegistrator.unregister());

const WIDE = (chars: string) => ({ char: chars.codePointAt(0) ?? 0, chars, width: 2 });
const CONTINUATION = { char: 0, width: 0 };
const NARROW = (chars: string) => ({ char: chars.codePointAt(0) ?? 0, chars, width: 1 });

function rowOf(cells: readonly Record<string, unknown>[], lineLen = cells.length) {
  const container = document.createElement("div");
  container.className = "term-grid";
  const row = document.createElement("div");
  row.className = "term-row";
  container.appendChild(row);
  const renderer = new Renderer(container, { renderer: "webgl" });
  renderer.cols = lineLen;
  renderer.rows = 1;
  const cellAt = (col: number) => cells[col] ?? { char: 32, chars: " ", width: 1 };
  const build = (cursorCol = -1, plain = true) => {
    buildRow(renderer, row, cellAt, lineLen, cursorCol, 0, plain);
    return row;
  };
  return { renderer, row, cellAt, build };
}

function textNodeAt(row: Element, index: number): [Node, number] {
  const walker = row.ownerDocument.createTreeWalker(row, NodeFilter.SHOW_TEXT);
  let at = index;
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    const length = node.textContent?.length ?? 0;
    if (at <= length) return [node, at];
    at -= length;
  }
  throw new Error(`no text at ${index}`);
}

test("a wide run in a plain row is one span with the same text, and no wide-cell spans", () => {
  const cells = [NARROW("a"), WIDE("한"), CONTINUATION, WIDE("글"), CONTINUATION, NARROW("b")];
  const { renderer, row, build } = rowOf(cells);
  build();
  expect(row.querySelectorAll("span").length).toBe(1);
  expect(row.querySelectorAll(".term-wide").length).toBe(0);
  expect(row.textContent).toBe("a한글b");
  const content = renderer.rowText.get(row);
  expect(content?.text).toBe("a한글b");
  expect(content?.specialCells.map(({ col, width }) => ({ col, width }))).toEqual([
    { col: 1, width: 2 },
    { col: 3, width: 2 },
  ]);
});

test("a plain row's columns come from its text and special cells, at cell boundaries and inside a cell", () => {
  const cells = [NARROW("a"), WIDE("한"), CONTINUATION, WIDE("글"), CONTINUATION, NARROW("b")];
  const { renderer, row, build } = rowOf(cells);
  build();
  const columns = [0, 1, 2, 3, 4].map((index) => {
    const [node, offset] = textNodeAt(row, index);
    return renderer.columnAtPoint(row, node, offset);
  });
  expect(columns).toEqual([0, 1, 3, 5, 6]);
  expect(renderer.columnAtPoint(row, row, row.childNodes.length)).toBe(renderer.cols);
});

test("a multi-code-unit cell snaps its interior to the cell's end, as its one span did", () => {
  const emoji = WIDE("\u{1f600}");
  const cells = [NARROW("a"), emoji, CONTINUATION, NARROW("e\u0301"), NARROW("z")];
  const { renderer, row, build } = rowOf(cells, 6);
  build();
  const at = (index: number) => {
    const [node, offset] = textNodeAt(row, index);
    return renderer.columnAtPoint(row, node, offset);
  };
  expect([0, 1, 2, 3, 4, 5, 6, 7].map(at)).toEqual([0, 1, 3, 3, 4, 4, 5, 6]);
});

test("the cursor cell is its own span in a plain row and keeps its box at the cell's columns", () => {
  const cells = [NARROW("a"), WIDE("한"), CONTINUATION, NARROW("b"), NARROW("c")];
  const { renderer, row, build } = rowOf(cells, 5);
  build(1);
  expect(row.querySelectorAll(".term-wide").length).toBe(0);
  const cursor = row.querySelector(".term-cursor");
  expect(cursor?.textContent).toBe("한");
  expect(row.textContent).toBe("a한bc");
  expect((cursor as HTMLElement | null)?.style.getPropertyValue("--term-span-cols")).toBe("2");
  const [node, offset] = textNodeAt(row, 3);
  expect(renderer.columnAtPoint(row, node, offset)).toBe(4);
});

test("a link in a plain row is one anchor whose span covers the link's cells", () => {
  const link = { linkUri: "https://example.com/x", linkKey: "one" };
  const cells = [
    NARROW("a"),
    { ...NARROW("h"), ...link },
    { ...WIDE("한"), ...link },
    { ...CONTINUATION, ...link },
    { ...NARROW("x"), ...link },
    NARROW("z"),
  ];
  const { renderer, row, build } = rowOf(cells, 6);
  build();
  const anchor = row.querySelector("a.term-link");
  expect(anchor?.getAttribute("href")).toBe("https://example.com/x");
  expect(anchor?.querySelectorAll("span").length).toBe(1);
  expect((anchor?.querySelector("span") as HTMLElement | null)?.style.getPropertyValue("--term-span-cols")).toBe("4");
  expect(anchor?.textContent).toBe("h한x");
  expect(row.textContent).toBe("ah한xz");
  expect(renderer.columnAtPoint(row, anchor as Node, anchor?.childNodes.length ?? 0)).toBe(5);
});

test("without the canvas path the row keeps its wide-cell spans and span-box columns", () => {
  const cells = [NARROW("a"), WIDE("한"), CONTINUATION, WIDE("글"), CONTINUATION, NARROW("b")];
  const { renderer, row, build } = rowOf(cells);
  build(-1, false);
  expect(row.querySelectorAll(".term-wide").length).toBe(2);
  expect(row.textContent).toBe("a한글b");
  const [node, offset] = textNodeAt(row, 0);
  expect(renderer.columnAtPoint(row, node, offset)).toBeNull();
});
