import { describe, expect, test } from "bun:test";
import { DEFAULT_INSPECTOR, inspectorOf, readUiDoc, withHold, withInspector } from "./ui-doc.ts";

const written = {
  v: 1,
  other: { kept: true },
  inspector: {
    spc1: { open: true, tab: "changes", width: 999, changes: { folder: "~/w", draft: "wip" } },
    spc2: { open: "yes", tab: "git" },
  },
  holds: { "local/tb1/p1": { kind: "agent", terminal: "t9" }, "not an address": { kind: "human" } },
};

describe("the doriterm.ui document", () => {
  test("reads another client's document tolerantly", () => {
    const doc = readUiDoc(written);
    expect(inspectorOf(doc, "spc1")).toEqual({ open: true, tab: "changes", changes: { folder: "~/w", draft: "wip" } });
    expect(inspectorOf(doc, "spc2")).toEqual(DEFAULT_INSPECTOR);
    expect(inspectorOf(doc, "never")).toEqual(DEFAULT_INSPECTOR);
    expect(doc.holds).toEqual({ "local/tb1/p1": { kind: "agent", terminal: "t9" } });
    expect(readUiDoc(null).inspector).toEqual({});
  });

  test("an inspector edit changes only its space and keeps unknown fields", () => {
    const next = withInspector(readUiDoc(written), "spc1", { tab: "files" });
    expect(next).toEqual({
      ...written,
      inspector: { ...written.inspector, spc1: { ...written.inspector.spc1, tab: "files" } },
    });
    expect(withInspector(readUiDoc(written), "spc1", { tab: "changes" })).toBeNull();
  });

  test("holds are taken and released by address", () => {
    const doc = readUiDoc(written);
    const taken = withHold(doc, "local/tb2/p2", { kind: "agent", terminal: "t3" });
    expect(taken?.["holds"]).toEqual({ ...written.holds, "local/tb2/p2": { kind: "agent", terminal: "t3" } });
    expect(withHold(doc, "local/tb1/p1", { kind: "agent", terminal: "t9" })).toBeNull();
    expect(withHold(doc, "local/tb1/p1", null)?.["holds"]).toEqual({ "not an address": { kind: "human" } });
    expect(withHold(doc, "local/tb9/p9", null)).toBeNull();
  });

  test("reads an agent's focus request; one that names no pane or no time is no request", () => {
    const by = { kind: "agent", terminal: "t7" } as const;
    expect(readUiDoc({ focus: { pane: "local/tb1/p1", at: 5, by } }).focus).toEqual({
      pane: "local/tb1/p1",
      at: 5,
      by,
    });
    expect(readUiDoc({ focus: { pane: "local/tb1/p1", at: 5 } }).focus).toEqual({ pane: "local/tb1/p1", at: 5 });
    expect(readUiDoc({ focus: { pane: "local/spc1/inspector", at: 5 } }).focus).toBeUndefined();
    expect(readUiDoc({ focus: { pane: "local/tb1/p1", at: "5" } }).focus).toBeUndefined();
    expect(readUiDoc(written).focus).toBeUndefined();
  });
});
