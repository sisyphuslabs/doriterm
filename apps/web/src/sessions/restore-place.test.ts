import { expect, test } from "bun:test";
import type { JsonObject } from "@doriface/protocol";
import { panesOf, tabsOf, terminalBlock } from "@doriface/protocol/layout";
import { restoreInPlace } from "./restore-place.ts";

const doc = (): JsonObject => ({
  spaces: [
    {
      id: "spc1",
      name: "api",
      tabs: [
        {
          id: "tb1",
          name: "api",
          root: { id: "r1", type: "row", children: [terminalBlock("p1", "t4"), terminalBlock("p2", "t5")] },
        },
      ],
    },
  ],
});

test("the restored terminal takes the pane its stopped one held, in the same tab and position", () => {
  const placed = restoreInPlace(doc(), "t4", "t9");
  expect(placed?.tab).toBe("tb1");
  expect(placed?.pane).toBe("p1");
  const panes = panesOf(tabsOf(placed?.doc ?? {})[0]?.root ?? {});
  expect(panes.map(({ id, terminal }) => [id, terminal])).toEqual([
    ["p1", "t9"],
    ["p2", "t5"],
  ]);
});

test("a stopped terminal no pane shows is not placed", () => {
  expect(restoreInPlace(doc(), "t7", "t9")).toBeNull();
});
