import type { JsonObject } from "@doriface/protocol";
import { expect, test } from "bun:test";
import { readUiDoc } from "@doriface/protocol/panels";
import { agentStatus, needsYouCount, type Session } from "./attention.ts";
import { withHandovers } from "./handed-pages.ts";

const session = (address: string, fields: Partial<Session> = {}): Session => ({
  address,
  argv: ["sh"],
  cols: 80,
  rows: 24,
  created_ms: 0,
  cwd: "/work",
  labels: {},
  screen: "exact",
  state: "live",
  status: { state: "working" },
  ...fields,
});
const layout = (machine: string | null, hold: JsonObject) => ({
  machine,
  ui: readUiDoc({ holds: { "local/tb/p": hold } }),
});
const handover = { id: "h1", by: "t7", reason: "Sign in", at: 1 };

test("an agent whose page the person has needs them, on its own machine only", () => {
  const terminals = [session("t7"), session("box/t7"), session("t8")];
  const marked = withHandovers(terminals, [layout("box", { kind: "human", handover })]);
  expect(marked.map(agentStatus)).toEqual(["working", "blocked", "working"]);
  expect(needsYouCount(marked)).toBe(1);
});

test("a page given back, or none, leaves the list itself as it was", () => {
  const terminals = [session("t7")];
  const returned = layout(null, { kind: "agent", terminal: "t7", handover: { ...handover, returned: 2 } });
  expect(withHandovers(terminals, [returned])).toBe(terminals);
  expect(withHandovers(terminals, [layout(null, { kind: "human" })])).toBe(terminals);
});

test("a hand-over the person is not asked for marks nobody", () => {
  const terminals = [session("t7")];
  for (const unread of [{ by: "t7" }, { ...handover, returned: 2 }, { ...handover, id: "" }])
    expect(withHandovers(terminals, [layout(null, { kind: "human", handover: unread })])).toBe(terminals);
});

test("a marked terminal stays the same object from render to render", () => {
  const terminals = [session("t7")];
  const out = layout(null, { kind: "human", handover });
  expect(withHandovers(terminals, [out])[0]).toBe(withHandovers(terminals, [out])[0]);
});
