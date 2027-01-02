import { expect, test } from "bun:test";
import type { GridSize } from "./given-sizes.ts";
import { HostSize, type SizedStream, type ViewGrid } from "./host-size.ts";

const stream: SizedStream = { resize: () => true, focus: () => true };

function grid(box: GridSize): ViewGrid {
  const view = {
    autoResize: true,
    cols: box.cols,
    rows: box.rows,
    resize(cols: number, rows: number) {
      view.cols = cols;
      view.rows = rows;
    },
    fit() {
      view.resize(box.cols, box.rows);
    },
  };
  return view;
}

/** A watching phone at 44x31 attached alone, so the core took its size. */
function watchingPhone(): { readonly size: HostSize; readonly view: ViewGrid } {
  const size = new HostSize(true);
  const view = grid({ cols: 44, rows: 31 });
  const asked = size.asks(view);
  size.attached(stream, view, { asked, size: asked, reattach: null });
  return { size, view };
}

test("without the core's word, a size this view never gave is another viewer's, which it follows", () => {
  const { size, view } = watchingPhone();
  size.ptySized(stream, view, { cols: 120, rows: 40 });
  expect(size.followingPty).toBe(true);
  expect({ cols: view.cols, rows: view.rows, autoResize: view.autoResize }).toEqual({
    cols: 120,
    rows: 40,
    autoResize: false,
  });
});

test("a SIZE_CONTROL notice saying this view leads keeps its own box, whatever size it names (#4098)", () => {
  const { size, view } = watchingPhone();
  size.ptySized(stream, view, { cols: 120, rows: 40 }, true);
  expect(size.followingPty).toBe(false);
  expect({ cols: view.cols, rows: view.rows, autoResize: view.autoResize }).toEqual({
    cols: 44,
    rows: 31,
    autoResize: true,
  });
});

test("a SIZE_CONTROL notice saying another viewer leads is followed, even at a size this view once gave (#4098)", () => {
  const { size, view } = watchingPhone();
  size.ptySized(stream, view, { cols: 44, rows: 31 }, false);
  expect(size.followingPty).toBe(true);
  expect(view.autoResize).toBe(false);
});
