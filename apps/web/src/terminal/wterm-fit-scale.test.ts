import { afterEach, expect, test } from "bun:test";
import { join } from "node:path";
import { makeEl, swapGlobals, wtermDist } from "./wterm-gpu-fakes.ts";

/**
 * The installed (patched) @wterm/dom under a host that shows the grid at a scale (pty-fit-scale.ts): the scroll area is
 * in the element's pixels and the renderer in the grid's own, so a view a quarter the size shows four times the rows,
 * and the input field stands on the cell as it is shown (#5564). Only the core and the renderer are stand-ins.
 */

const ROW = 20;
const CELL = 10;
const ROWS = 30;
const HISTORY = 100;

interface Frame {
  readonly scrollTop: number;
  readonly maxScrollTop: number;
}

interface Terminal {
  readonly element: { scrollTop: number };
  setFitScale(scale: number): void;
  _readRender(): Frame;
  _renderFrame(frame: Frame): void;
}

let restore = (): void => {};
afterEach(() => restore());

async function terminalAt(scroll: { readonly top: number; readonly away: boolean }) {
  restore = swapGlobals({ getComputedStyle: () => ({ paddingTop: "0px", paddingBottom: "0px" }) });
  const { WTerm } = (await import(join(wtermDist, "wterm.js"))) as { WTerm: { prototype: object } };
  const drawn: Record<string, unknown>[] = [];
  const terminal = Object.assign(Object.create(WTerm.prototype) as Terminal, {
    element: { ...makeEl(), clientHeight: 600, scrollHeight: (HISTORY + ROWS) * ROW, scrollTop: scroll.top },
    bridge: { getScrollbackCount: () => HISTORY },
    renderer: { render: (_core: object, viewport: Record<string, unknown>) => drawn.push(viewport) },
    rows: ROWS,
    _rowHeight: ROW,
    _charWidth: CELL,
    _fitScale: 1,
    _keyboardInset: 0,
    _historySelection: { statusHeight: 0 },
    _pendingResizeScrollTop: null,
    _shouldScrollToBottom: !scroll.away,
    _scrolledAway: scroll.away,
    _canRender: () => true,
    _scheduleRender() {},
  });
  const draw = (): Frame => {
    const frame = terminal["_readRender"]();
    terminal["_renderFrame"](frame);
    return frame;
  };
  return { terminal, draw, drawn };
}

test("a view at its end draws every history row its scale makes room for, and ends where the scaled rows do", async () => {
  const { terminal, draw, drawn } = await terminalAt({ top: 2000, away: false });
  expect(draw().maxScrollTop).toBe((HISTORY + ROWS) * ROW - 600);
  expect(drawn[0]).toMatchObject({ scrollTop: 2000, clientHeight: 600, rowHeight: ROW, charWidth: CELL });

  terminal.setFitScale(0.25);
  // 600 px show 120 rows of 5 px: the 30 live ones and 90 of history, so the first drawn is row 10.
  expect(draw().maxScrollTop).toBe((HISTORY + ROWS) * 5 - 600);
  expect(drawn[1]).toMatchObject({ scrollTop: 10 * ROW, clientHeight: 120 * ROW, rowHeight: ROW, charWidth: CELL });
});

test("a reader away from the end keeps the line at the top of their view as the scale comes and goes", async () => {
  const { terminal, draw, drawn } = await terminalAt({ top: 40 * ROW, away: true });
  terminal.setFitScale(0.25);
  const scaled = draw();
  expect(scaled.scrollTop).toBe(40 * 5);
  expect(drawn[0]).toMatchObject({ scrollTop: 40 * ROW });

  Object.assign(terminal, { _pendingResizeScrollTop: null });
  terminal.element.scrollTop = scaled.scrollTop;
  terminal.setFitScale(1);
  expect(draw().scrollTop).toBe(40 * ROW);
  expect(drawn[1]).toMatchObject({ scrollTop: 40 * ROW });
});

test("the input field stands on the cursor's cell as it is shown and never reaches past the grid", async () => {
  const { InputHandler } = (await import(join(wtermDist, "input.js"))) as { InputHandler: { prototype: object } };
  const style: Record<string, string> = {};
  const box = { left: 0, top: 0, clientLeft: 0, clientTop: 0, scrollLeft: 0, scrollTop: 0 };
  const row = { getBoundingClientRect: () => ({ left: 8, top: HISTORY * 5 }) };
  let scale = 0.25;
  const input = Object.assign(Object.create(InputHandler.prototype) as { positionTextarea(): void }, {
    element: { ...box, getBoundingClientRect: () => box, querySelector: () => row },
    textarea: { style },
    touchPrimary: true,
    composing: false,
    localPreedit: "",
    layoutKey: null,
    placedBase: null,
    placedScale: 1,
    getCellSize: () => ({ charWidth: CELL, rowHeight: ROW, scale }),
    getBridge: () => ({
      getCursor: () => ({ row: ROWS - 1, col: 4 }),
      getCols: () => 100,
      getRows: () => ROWS,
      getScrollbackCount: () => HISTORY,
    }),
  });
  input.positionTextarea();
  expect(style).toMatchObject({
    left: "18px",
    top: `${(HISTORY + ROWS - 1) * 5}px`,
    height: "calc(var(--term-row-height) * 0.25)",
  });

  scale = 1;
  input.positionTextarea();
  expect(style).toMatchObject({ left: "48px", height: "var(--term-row-height)" });
});
