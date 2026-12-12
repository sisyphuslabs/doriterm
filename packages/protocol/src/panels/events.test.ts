import { describe, expect, test } from "bun:test";
import type { JsonObject } from "../json.ts";
import { panelEventsBetween, type PanelDocs } from "./events.ts";
import { readUiDoc, type Actor } from "./ui-doc.ts";

const agent: Actor = { kind: "agent", terminal: "t9" };

const layout = (panes: readonly JsonObject[]): JsonObject => ({
  spaces: [
    {
      id: "spc1",
      name: "website",
      tabs: [{ id: "tb1", name: "deploy", root: { id: "s1", type: "row", children: panes } }],
    },
  ],
});
const block = (id: string, content: JsonObject): JsonObject => ({ id, type: "block", content });
const docs = (panes: readonly JsonObject[], ui: JsonObject = {}): PanelDocs => ({
  layout: layout(panes),
  ui: readUiDoc(ui),
});
const types = (before: PanelDocs, after: PanelDocs): readonly string[] =>
  panelEventsBetween("local", before, after, agent).map((event) => `${event.type} ${event.pane}`);

const terminal = block("p1", { terminal: "t1" });
const viewer = (props: JsonObject): JsonObject => block("p2", { mod: "doriterm.file", props });

describe("panel events between two document versions", () => {
  test("opening and closing a panel; terminals and foreign mods make none", () => {
    const foreign = block("p3", { mod: "files" });
    const before = docs([terminal, foreign]);
    const after = docs([terminal, foreign, viewer({ path: "~/a.ts" })]);
    expect(types(before, after)).toEqual(["panel.viewer.opened local/tb1/p2"]);
    expect(types(after, before)).toEqual(["panel.viewer.closed local/tb1/p2"]);
  });

  test("a prop change is named by its own event, anything else is updated", () => {
    const before = docs([viewer({ path: "~/a.pdf", page: 1 })]);
    const after = docs([viewer({ path: "~/a.pdf", page: 2, zoom: 2, rotate: 90, extra: true })]);
    expect(types(before, after)).toEqual([
      "panel.viewer.paged local/tb1/p2",
      "panel.viewer.zoomed local/tb1/p2",
      "panel.viewer.rotated local/tb1/p2",
      "panel.viewer.updated local/tb1/p2",
    ]);
    const event = panelEventsBetween("local", before, after, agent)[0];
    expect(event?.actor).toEqual(agent);
    expect(event?.state).toEqual({ path: "~/a.pdf", page: 2, zoom: 2, rotate: 90, extra: true });
  });

  test("the inspector opens, switches tab and is held like a pane", () => {
    const closed = docs([]);
    const open = docs([], { inspector: { spc1: { open: true, tab: "files" } } });
    expect(types(closed, open)).toEqual(["panel.files.opened local/spc1/inspector"]);
    const changes = docs([], { inspector: { spc1: { open: true, tab: "changes" } } });
    // Switching tab closes the Files panel and opens the Changes one at the same address.
    expect(types(open, changes)).toEqual([
      "panel.changes.opened local/spc1/inspector",
      "panel.files.closed local/spc1/inspector",
    ]);
    const held = docs([], {
      inspector: { spc1: { open: true, tab: "changes" } },
      holds: { "local/spc1/inspector": agent },
    });
    expect(types(changes, held)).toEqual(["panel.changes.held local/spc1/inspector"]);
    expect(types(held, changes)).toEqual(["panel.changes.released local/spc1/inspector"]);
  });
});
