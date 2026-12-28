import { describe, expect, test } from "bun:test";
import { grantOf } from "./browser-grant.ts";
import { handoverIn, readHandover, withCut, withReturn } from "./browser-handover.ts";
import { readUiDoc } from "./ui-doc.ts";

const PANE = "local/tb1/p1";
const handover = { id: "h1", by: "t9", reason: "Sign in to the registry", at: 1 };
const written = {
  other: { kept: true },
  holds: { [PANE]: { kind: "human", handover }, "local/tb2/p2": { kind: "human" } },
};

describe("a page an agent gave to the person", () => {
  test("carries no grant, and says who gave it and why", () => {
    expect(grantOf(readUiDoc(written), PANE)).toBeNull();
    expect(readHandover(handover)).toEqual({ id: "h1", by: "t9", reason: "Sign in to the registry" });
  });

  test("the cut and the return are written into the hand-over they answer, every other field kept", () => {
    const cut = withCut(readUiDoc(written), PANE, "h1", "a1");
    expect(cut).toEqual({
      ...written,
      holds: { ...written.holds, [PANE]: { kind: "human", handover: { ...handover, cut: "a1" } } },
    });
    const returned = withReturn(readUiDoc(cut), PANE, "h1", 5);
    expect(readUiDoc(returned).holds[PANE]).toEqual({ kind: "agent", terminal: "t9" });
    expect(grantOf(readUiDoc(returned), PANE)).toBeNull();
    expect(withReturn(readUiDoc(returned), PANE, "h1", 6)).toBeNull();
  });

  test("a hold that changed in between is left alone", () => {
    const taken = readUiDoc({ holds: { [PANE]: { kind: "agent", terminal: "t4", key: "a".repeat(64) } } });
    expect(withCut(taken, PANE, "h1", "a1")).toBeNull();
    expect(withReturn(readUiDoc(written), PANE, "h2", 5)).toBeNull();
  });

  test("a hold that asks to drive the page hands nothing over, whatever else it carries", () => {
    const both = readUiDoc({ holds: { [PANE]: { kind: "agent", terminal: "t9", key: "a".repeat(64), handover } } });
    expect(handoverIn(both, PANE)).toBeNull();
    expect(withCut(both, PANE, "h1", "a1")).toBeNull();
    expect(withReturn(both, PANE, "h1", 5)).toBeNull();
    expect(handoverIn(readUiDoc(written), PANE)).toEqual(handover);
    expect(
      handoverIn(readUiDoc({ holds: { [PANE]: { kind: "human", handover: { id: "h1", by: "t9" } } } }), PANE),
    ).toBeNull();
  });

  test.each(["Doriterm", "doriterm", "System", "T9", "t9 ", " t9", "\u04429", "t9 (Doriterm)", ""])(
    "%j is no address of an agent, so nobody is asked in its name",
    (by) => {
      expect(readHandover({ ...handover, by })).toBeNull();
    },
  );

  test("an agent outside a terminal is named by its process", () => {
    expect(readHandover({ ...handover, by: "pid-4123" })?.by).toBe("pid-4123");
  });

  test("a reason is one line of plain text, whoever wrote it", () => {
    const reason = `Sign in\n\u202Enow${"!".repeat(300)}`;
    const read = readHandover({ ...handover, reason });
    expect(read?.reason).toStartWith("Sign in now!");
    expect(read?.reason).toHaveLength(200);
  });
});
