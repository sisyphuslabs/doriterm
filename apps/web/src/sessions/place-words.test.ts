import { expect, test } from "bun:test";
import type { JsonObject } from "@doriface/protocol";
import { terminalBlock } from "@doriface/protocol/layout";
import { placeWords } from "./place-words.ts";

const doc = (type: string, children: readonly JsonObject[]): JsonObject => ({
  spaces: [{ id: "s1", name: "api", tabs: [{ id: "tb1", name: "api", root: { id: "r", type, children } }] }],
});

test("names the tab and the half a terminal sat in", () => {
  const split = doc("row", [terminalBlock("p1", "t4"), terminalBlock("p2", "t5")]);
  expect(placeWords(split, "t4")).toBe("was in tab api, left half");
  expect(placeWords(split, "t5")).toBe("was in tab api, right half");
  expect(placeWords(doc("column", [terminalBlock("p1", "t4"), terminalBlock("p2", "t5")]), "t5")).toBe(
    "was in tab api, bottom half",
  );
});

test("an unnamed tab is named by its number among its space's tabs, as the strip shows it", () => {
  const unnamed: JsonObject = {
    spaces: [
      {
        id: "s1",
        name: "api",
        tabs: [
          { id: "tb1", name: "", root: { id: "r1", type: "row", children: [terminalBlock("p1", "t1")] } },
          { id: "tb2", name: "", root: { id: "r2", type: "row", children: [terminalBlock("p2", "t2")] } },
        ],
      },
    ],
  };
  expect(placeWords(unnamed, "t2")).toBe("was in tab 2");
});

test("a lone pane names only its tab; three panes say which; an unshown terminal says nothing", () => {
  expect(placeWords(doc("row", [terminalBlock("p1", "t4")]), "t4")).toBe("was in tab api");
  const three = doc("row", [terminalBlock("p1", "t1"), terminalBlock("p2", "t2"), terminalBlock("p3", "t3")]);
  expect(placeWords(three, "t2")).toBe("was in tab api, pane 2 of 3");
  expect(placeWords(three, "t9")).toBeUndefined();
});
