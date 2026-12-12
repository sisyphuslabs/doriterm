import { expect, test } from "bun:test";
import { PaneFitDiagnostic } from "./pane-fit.ts";

const pane = {
  paneId: "p1",
  renderer: "webgl",
  cols: 80,
  rows: 20,
  cellHeight: 20,
  clientHeight: 604,
  clientWidth: 800,
  paddingY: 4,
  devicePixelRatio: 2,
  followingPty: false,
} as const;

test("a reconnect with a short grid warns once per pane and preserves the last resize source", () => {
  const warnings: unknown[] = [];
  const fit = new PaneFitDiagnostic((event) => warnings.push(event));
  fit.lastResizeSource = "sidebar";
  fit.held = true;
  fit.reconnectedAt = 100;
  fit.check(pane, 350);
  fit.check(pane, 800);
  expect(warnings).toEqual([
    {
      event: "pane-fit-mismatch",
      ...pane,
      held: true,
      lastResizeSource: "sidebar",
      sinceReconnectMs: 250,
    },
  ]);
  const other = new PaneFitDiagnostic((event) => warnings.push(event));
  other.check({ ...pane, paneId: "p2" }, 800);
  expect(warnings).toHaveLength(2);
  fit.check(pane, 60_350);
  expect(warnings).toHaveLength(3);
});

test("a fit, up to one spare or clipped row, and a hidden or unmeasured pane stay quiet", () => {
  const warnings: unknown[] = [];
  const fit = new PaneFitDiagnostic((event) => warnings.push(event));
  for (const clientHeight of [404, 424, 384, 0]) fit.check({ ...pane, clientHeight }, 0);
  fit.check({ ...pane, cellHeight: 0 }, 0);
  expect(warnings).toEqual([]);
  fit.check({ ...pane, clientHeight: 383, renderer: "dom" }, 0);
  expect(warnings).toMatchObject([{ renderer: "dom", sinceReconnectMs: null }]);
});
