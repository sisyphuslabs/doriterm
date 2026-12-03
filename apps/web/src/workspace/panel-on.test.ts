import { describe, expect, test } from "bun:test";
import { panelOn } from "./panel-on.ts";

describe("panelOn: the machine a panel reads its file on (#3393)", () => {
  test("a panel that names its machine reads there, whoever's window holds it", () => {
    expect(panelOn({ path: "/a", on: "box" }, null)).toBe("box");
    expect(panelOn({ path: "/a", on: "box" }, "build")).toBe("box");
  });

  test("a panel that names none reads on the machine whose window holds it, not on this client's core", () => {
    expect(panelOn({ path: "/a" }, "build")).toBe("build");
    expect(panelOn(null, "build")).toBe("build");
  });

  test("a panel of this core's own window that names none reads on this core", () => {
    expect(panelOn({ path: "/a" }, null)).toBeNull();
    expect(panelOn({ path: "/a", on: 3 }, null)).toBeNull();
  });
});
