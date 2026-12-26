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
