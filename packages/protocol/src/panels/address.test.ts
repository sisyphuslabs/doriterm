import { describe, expect, test } from "bun:test";
import { formatPanelAddress, inspectorAddress, paneAddress, parsePanelAddress } from "./address.ts";

describe("panel addresses", () => {
  test("a pane and an inspector address parse back to their parts", () => {
    expect(parsePanelAddress(paneAddress("build-box", "tb3", "p7"))).toEqual({
      at: "pane",
      machine: "build-box",
      tab: "tb3",
      pane: "p7",
    });
    expect(parsePanelAddress(inspectorAddress("local", "spc1"))).toEqual({
      at: "inspector",
      machine: "local",
      space: "spc1",
    });
  });

  test.each(["", "a/b", "a/b/c/d", "a//c", "a/b c/p1", "/tb/p"])("%p is no address", (text) => {
    expect(parsePanelAddress(text)).toBeNull();
  });

  test("a part that would not parse back is refused", () => {
    expect(() => formatPanelAddress({ at: "pane", machine: "a/b", tab: "t", pane: "p" })).toThrow(RangeError);
    expect(() => formatPanelAddress({ at: "pane", machine: "m", tab: "t", pane: "inspector" })).toThrow(RangeError);
  });
});
