import { expect, test } from "bun:test";
import { HostSize } from "./host-size.ts";

test("a background pane drops its deferred fit on handoff and needs only focus at its original size (#3753)", () => {
  const pane = new HostSize(false);
  const frames: string[] = [];
  const stream = {
    resize: (cols: number, rows: number) => (frames.push(`resize ${cols}x${rows}`), true),
    focus: (gained: boolean) => (frames.push(`focus ${gained}`), true),
  };
  const box = { cols: 80, rows: 24 };
  const view = {
    ...box,
    autoResize: true,
    resize(cols: number, rows: number) {
      this.cols = cols;
      this.rows = rows;
    },
    fit() {
      this.resize(box.cols, box.rows);
    },
  };
  const asked = pane.asks(view);
  box.cols = 90;
  view.fit();
  pane.attached(stream, view, { asked, size: { cols: 110, rows: 30 }, reattach: "background" });
  pane.ptySized(stream, view, { cols: 120, rows: 30 });
  box.cols = asked.cols;
  pane.focus(stream, true);
  expect([view.cols, view.rows]).toEqual([80, 24]);
  expect(frames).toEqual(["focus true"]);
});

/** A pane and the FOCUS frames its streams take; one that was cut off takes none. */
function focusPane() {
  const pane = new HostSize(false);
  const told: string[] = [];
  const link = { up: true };
  const stream = {
    resize: () => link.up,
    focus: (gained: boolean) => {
      if (link.up) told.push(gained ? "in" : "out");
      return link.up;
    },
  };
  const size = { cols: 80, rows: 24 };
  const view = { ...size, autoResize: true, resize: () => undefined, fit: () => undefined };
  const attach = (reattach: "in use" | "background" | null): void => {
    link.up = true;
    pane.attached(stream, view, { asked: pane.asks(view), size, reattach });
  };
  return { pane, stream, told, link, attach };
}

test("a focus lost while the link was down is told once the stream is back, and only once (#5148)", () => {
  const { pane, stream, told, link, attach } = focusPane();
  attach(null);
  pane.focus(stream, true);
  link.up = false;
  pane.focus(stream, false);
  attach("background");
  attach("background");
  expect(told).toEqual(["in", "out"]);
});

test("so is one lost with no stream at all, by a view that took the focus before its first attach", () => {
  const { pane, told, attach } = focusPane();
  pane.focus(null, true);
  attach(null);
  pane.focus(null, false);
  attach("background");
  expect(told).toEqual(["out"]);
});

test("a reattach tells no loss that was told, that ended while the link was down, or that came before the first attach", () => {
  const { pane, stream, told, attach } = focusPane();
  pane.focus(null, false);
  attach("background");
  expect(told).toEqual([]);
  pane.focus(stream, true);
  pane.focus(stream, false);
  attach("background");
  expect(told).toEqual(["in", "out"]);
  pane.focus(null, false);
  pane.focus(null, true);
  attach("in use");
  expect(told).toEqual(["in", "out", "in"]);
});
