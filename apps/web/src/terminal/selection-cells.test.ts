import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { selectedCells } from "./selection-cells.ts";

const CELL = 10;
const COLS = 12;

let grid: HTMLElement;

const widthOf = (list: readonly HTMLElement[]): number =>
  list.reduce((sum, span) => sum + Number(span.dataset["cells"]), 0);

/** A span's place in its row, as the cells before it make it; its own width is `data-cells`. */
function box(this: HTMLElement): DOMRect {
  const row = this.closest(".term-row");
  const spans = [...(row?.querySelectorAll<HTMLElement>("[data-cells]") ?? [])];
  const at = this === row ? 0 : spans.findIndex((span) => span === this || this.contains(span));
  const own =
    this.dataset["cells"] === undefined ? widthOf([...this.querySelectorAll<HTMLElement>("[data-cells]")]) : 0;
  // Rows start 100 px into the page.
  const width = (own || Number(this.dataset["cells"] ?? 0)) * CELL;
  return { left: 100 + widthOf(spans.slice(0, at)) * CELL, width } as DOMRect;
}

beforeAll(() => {
  GlobalRegistrator.register();
  HTMLElement.prototype.getBoundingClientRect = box;
});
afterAll(async () => {
  // Element's own answer again, for the files that run after this one.
  Reflect.deleteProperty(HTMLElement.prototype, "getBoundingClientRect");
  await GlobalRegistrator.unregister();
});

/** Two rows of runs, wide characters and a one-cell character that is not ASCII, and a link with its own spans. */
beforeEach(() => {
  document.body.innerHTML = `<p id="before">before</p><div class="term-grid">
    <div class="term-row"><span data-cells="3">git</span><span data-cells="2" class="term-wide">한</span><span data-cells="1">é</span><span data-cells="4">abcd</span></div>
    <div class="term-row"></div>
    <div class="term-row"><a class="term-link"><span data-cells="5">https</span><span data-cells="2" class="term-wide">글</span></a></div>
  </div><p id="after">after</p>`.replaceAll(/>\s+</g, "><");
  grid = document.querySelector<HTMLElement>(".term-grid") as HTMLElement;
});

const textOf = (holder: string): Node => {
  const span = [...document.querySelectorAll("span, p")].find((each) => each.textContent === holder);
  if (span?.firstChild == null) throw new Error(`no ${holder}`);
  return span.firstChild;
};
const select = (from: Node, start: number, to: Node, end: number) => {
  const range = document.createRange();
  range.setStart(from, start);
  range.setEnd(to, end);
  return range;
};
/** What is painted: per row its number and its columns. */
const painted = (range: Range, cell = CELL, cols = COLS) =>
  selectedCells(range, grid, cell, cols).map(({ row, from, to, left, width }) => {
    expect([left, width]).toEqual([from * CELL, (to - from) * CELL]);
    return [[...grid.children].indexOf(row), from, to];
  });

test.each([
  ["git", 1, "git", 3, [0, 1, 3]],
  ["git", 2, "abcd", 2, [0, 2, 8]],
  // Any part of a character is the whole of it, over both its cells.
  ["git", 3, "한", 1, [0, 3, 5]],
  ["한", 0, "é", 1, [0, 3, 6]],
  ["한", 1, "abcd", 1, [0, 5, 7]],
  // A link's own spans are cells like any other.
  ["https", 2, "글", 1, [2, 2, 7]],
] as const)("from %s at %d to %s at %d paints exactly those cells", (from, start, to, end, cells) => {
  expect(painted(select(textOf(from), start, textOf(to), end))).toEqual([[...cells]]);
});

test("over several rows the first is painted to its edge, the last from it, and an empty one between them whole", () => {
  expect(painted(select(textOf("abcd"), 1, textOf("https"), 2))).toEqual([
    [0, 7, 12],
    [1, 0, 12],
    [2, 0, 2],
  ]);
});

test("a selection that starts before the terminal or ends after it takes its rows from the edge", () => {
  expect(painted(select(textOf("before"), 2, textOf("git"), 2))).toEqual([[0, 0, 2]]);
  expect(painted(select(textOf("https"), 4, textOf("after"), 2))).toEqual([[2, 4, 12]]);
});

test("a selection given by a row's children, as the browser gives Select all, is read by its cells", () => {
  const [first] = grid.children;
  if (first === undefined) throw new Error("no row");
  expect(painted(select(first, 1, first, 3))).toEqual([[0, 3, 6]]);
  expect(painted(select(first, 0, first, first.childNodes.length))).toEqual([[0, 0, 12]]);
  const span = first.children[0] as Element;
  expect(painted(select(span, 0, span, 1))).toEqual([[0, 0, 3]]);
});

test("a selection given by a link's children, as a double or triple click may give it, is read by its cells", () => {
  const link = document.querySelector("a.term-link");
  if (link === null) throw new Error("no link");
  expect(painted(select(link, 0, link, 1))).toEqual([[2, 0, 5]]);
  expect(painted(select(link, 1, link, 2))).toEqual([[2, 5, 7]]);
  expect(painted(select(textOf("https"), 2, link, 1))).toEqual([[2, 2, 5]]);
});

test("nothing is painted for a caret, a selection elsewhere, or before the cells are measured", () => {
  const whole = select(textOf("git"), 0, textOf("abcd"), 4);
  expect(painted(select(textOf("git"), 1, textOf("git"), 1))).toEqual([]);
  expect(painted(select(textOf("before"), 0, textOf("before"), 3))).toEqual([]);
  expect(painted(whole, 0)).toEqual([]);
  expect(painted(whole, CELL, 0)).toEqual([]);
  grid.replaceChildren();
  expect(painted(select(document.body, 0, document.body, document.body.childNodes.length))).toEqual([]);
});

test("a plain GPU row's columns come from its resolver, not from its span boxes", () => {
  grid.replaceChildren();
  const row = document.createElement("div");
  row.className = "term-row";
  row.innerHTML = '<span data-cells="4">a한b</span>';
  grid.appendChild(row);
  const text = row.querySelector("span")?.firstChild;
  if (text === null || text === undefined) throw new Error("no text");
  const columns = [0, 1, 3, 4];
  const resolver = (at: HTMLElement, node: Node, offset: number) =>
    at === row ? (node === text ? (columns[offset] ?? null) : null) : null;
  const range = select(text, 1, text, 2);
  const rects = selectedCells(range, grid, CELL, COLS, 1, resolver).map(({ row: each, from, to }) => [
    [...grid.children].indexOf(each),
    from,
    to,
  ]);
  expect(rects).toEqual([[0, 1, 3]]);
  const none = selectedCells(range, grid, CELL, COLS, 1, () => null).map(({ from, to }) => [from, to]);
  expect(none).toEqual([]);
});
