import { expect, test } from "bun:test";
import type { FocusRequest } from "@doriface/protocol/panels";
import { focusStep, RECENT_INPUT_MS, type FocusInput } from "./agent-focus.ts";
import type { LayoutPane, LayoutTab } from "./layout-model.ts";

const pane = (id: string, fields: Partial<LayoutPane>): LayoutPane => ({
  id,
  address: null,
  mod: null,
  props: null,
  ...fields,
});
const tab = (id: string, name: string, panes: readonly LayoutPane[], machine: string | null = null): LayoutTab => ({
  key: machine === null ? id : `${machine}/${id}`,
  id,
  space: "sp1",
  spaceKey: "sp1",
  machine,
  name,
  root: { id, type: "row", children: [] },
  pinned: false,
  panes,
  readOnly: null,
  transient: false,
});

const TABS = [
  tab("tb1", "web", [
    pane("p1", { address: "t2" }),
    pane("p2", { mod: "doriterm.file", props: { path: "/srv/notes.md" } }),
  ]),
  tab("tb2", "review", [pane("p3", { address: "t7" })]),
];
const request: FocusRequest = { pane: "local/tb1/p2", at: 200, by: { kind: "agent", terminal: "t7" } };
const input = (fields: Partial<FocusInput>): FocusInput => ({
  request,
  seen: 100,
  machineId: null,
  tabs: TABS,
  lastInput: null,
  now: 10_000,
  ...fields,
});

test("a newer request moves an idle device to the pane, named by its file and the asking agent's tab", () => {
  expect(focusStep(input({}))).toEqual({
    seen: 200,
    step: { kind: "move", key: "tb1", pane: "p2", name: "notes.md", by: "review" },
  });
});

test("a person who typed or clicked within the last few seconds is offered the pane instead of moved", () => {
  const busy = focusStep(input({ lastInput: 10_000 - RECENT_INPUT_MS + 1 }));
  expect(busy.step).toMatchObject({ kind: "offer", key: "tb1", pane: "p2" });
  expect(focusStep(input({ lastInput: 10_000 - RECENT_INPUT_MS })).step.kind).toBe("move");
});

test("the request found when the document is first read, or one already seen, moves nobody", () => {
  expect(focusStep(input({ seen: undefined }))).toEqual({ seen: 200, step: { kind: "ignore" } });
  expect(focusStep(input({ seen: 200 })).step.kind).toBe("ignore");
  expect(focusStep(input({ seen: 300 }))).toEqual({ seen: 300, step: { kind: "ignore" } });
  expect(focusStep(input({ request: undefined, seen: undefined }))).toEqual({ seen: 0, step: { kind: "ignore" } });
});

test("a pane this window does not show is passed over, and another machine's tabs are keyed by its id", () => {
  expect(focusStep(input({ request: { pane: "local/tb1/gone", at: 200 } }))).toEqual({
    seen: 200,
    step: { kind: "ignore" },
  });
  const remote = [tab("tb9", "logs", [pane("p9", { address: "box/t1" })], "m1")];
  const step = focusStep(input({ request: { pane: "local/tb9/p9", at: 200 }, machineId: "m1", tabs: remote })).step;
  expect(step).toEqual({ kind: "move", key: "m1/tb9", pane: "p9", name: "logs", by: null });
});
