import { describe, expect, test } from "bun:test";
import { cellCharacterWidth, cellText, rowCopyText } from "./text.ts";
import {
  columnGrow,
  columnMaxChars,
  columnPriority,
  naturalWidth,
  neededWidth,
  trackWidths,
  visibleColumns,
} from "./widths.ts";
import { enabledRowIds, pickAfterClick, rowDisabled, rowRangeIds } from "./picking.ts";
import { truncateOf, truncateRuns, truncateText } from "./truncate.ts";

describe("column parsing and widths", () => {
  test("unknown truncate reads as end and missing numbers read as zero", () => {
    expect(truncateOf("start")).toBe("start");
    expect(truncateOf("middle")).toBe("middle");
    expect(truncateOf("end")).toBe("end");
    expect(truncateOf("nope")).toBe("end");
    expect(columnPriority(undefined)).toBe(0);
    expect(columnPriority(2)).toBe(2);
    expect(columnPriority(Number.NaN)).toBe(0);
    expect(columnGrow(-1)).toBe(0);
    expect(columnGrow(0)).toBe(0);
    expect(columnGrow(2)).toBe(2);
  });

  test("natural width estimates characters times eight plus padding", () => {
    expect(naturalWidth(4)).toBe(60);
    expect(columnMaxChars(60)).toBe(4);
    expect(columnMaxChars(0)).toBe(0);
  });

  test("cell widths account for shapes and marks", () => {
    expect(cellCharacterWidth("api")).toBe(3);
    expect(cellCharacterWidth({ text: "api", dot: "success" })).toBe(6);
    expect(cellCharacterWidth({ badge: { text: "ok" } })).toBe(4);
    expect(cellCharacterWidth({ button: { text: "Deploy", act: "deploy" } })).toBe(9);
    expect(cellCharacterWidth({ spark: { values: [1, 2] } })).toBe(8);
    expect(cellCharacterWidth({ meter: { value: 0.5 } })).toBe(8);
    expect(cellCharacterWidth([{ t: "ab" }, { t: "cde" }])).toBe(5);
  });
});

describe("row picking", () => {
  const rows = [
    { id: "a" },
    { id: "b", disabled: true },
    { id: "c", disabled: "busy" },
    { id: "d" },
    { title: "no id" },
  ];

  test("a row is disabled by the flag or a reason string", () => {
    expect(rowDisabled({ id: "a" })).toBe(false);
    expect(rowDisabled({ id: "b", disabled: true })).toBe(true);
    expect(rowDisabled({ id: "c", disabled: "busy" })).toBe(true);
  });

  test("select all collects only enabled row ids", () => {
    expect(enabledRowIds(rows)).toEqual(["a", "d", "4"]);
  });

  test("a shift range skips disabled rows in either direction", () => {
    expect(rowRangeIds(rows, "a", "d")).toEqual(["a", "d"]);
    expect(rowRangeIds(rows, "d", "a")).toEqual(["a", "d"]);
    expect(rowRangeIds(rows, "b", "d")).toEqual(["d"]);
    expect(rowRangeIds(rows, "a", "missing")).toEqual([]);
  });
});

describe("visibleColumns", () => {
  test("keeps everything that fits", () => {
    expect(visibleColumns([10, 20, 30], [0, 0, 0], 60)).toEqual([true, true, true]);
    expect(visibleColumns([], [], 0)).toEqual([]);
  });

  test("hides the lowest priority column first until the rest fit", () => {
    expect(visibleColumns([40, 30, 30], [5, 1, 2], 90)).toEqual([true, false, true]);
    expect(visibleColumns([40, 30, 30], [5, 1, 2], 45)).toEqual([true, false, false]);
  });

  test("equal priorities hide from the right and a missing priority is zero", () => {
    expect(visibleColumns([20, 20, 20, 20], [1, 1, 1, 1], 50)).toEqual([true, true, false, false]);
    expect(visibleColumns([20, 20, 20], [3], 45)).toEqual([true, true, false]);
  });

  test("the highest priority column stays when nothing fits", () => {
    expect(visibleColumns([50, 50, 50], [1, 3, 2], 10)).toEqual([false, true, false]);
  });

  test("a grow column counts as at most its floor width", () => {
    const floor = 100;
    const needs = [neededWidth(40, 0, floor), neededWidth(400, 1, floor)];
    expect(needs[1]).toBe(floor);
    expect(visibleColumns(needs, [3, 3], 200)).toEqual([true, true]);
  });
});

describe("trackWidths", () => {
  test("spare width goes to grow columns and a no-grow table keeps natural width", () => {
    expect(trackWidths([20, 30], [0, 1], 100, 10)).toEqual([20, 80]);
    expect(trackWidths([20, 30], [0, 0], 100, 10)).toEqual([20, 30]);
  });

  test("overflow shrinks grow columns to the floor first, then proportionally", () => {
    expect(trackWidths([40, 400], [0, 1], 200, 100)).toEqual([40, 160]);
    expect(trackWidths([100, 300], [0, 1], 100, 100)).toEqual([50, 50]);
    expect(trackWidths([200], [0], 100, 10)).toEqual([100]);
  });
});

describe("truncation", () => {
  test("fits unchanged and ellipsizes end, start and middle", () => {
    expect(truncateText("abcdefghij", 10, "middle")).toBe("abcdefghij");
    expect(truncateText("abcdefghij", 5, "end")).toBe("abcd…");
    expect(truncateText("abcdefghij", 5, "start")).toBe("…ghij");
    expect(truncateText("abcdefghij", 5, "middle")).toBe("ab…ij");
    expect(truncateText("abcdefghij", 1, "end")).toBe("…");
    expect(truncateText("abcdefghij", 0, "end")).toBe("");
  });

  test("counts code points instead of splitting surrogate pairs", () => {
    expect(truncateText("a😀bcdef", 4, "middle")).toBe("a😀…f");
  });

  test("middle drops whole leading directories from paths before cutting", () => {
    expect(truncateText("crates/term/src/cell.rs", 20, "middle")).toBe("…/term/src/cell.rs");
    expect(truncateText("crates/term/src/cell.rs", 16, "middle")).toBe("…/src/cell.rs");
    expect(truncateText("/Users/kether/projects/home/AGENTS.md", 16, "middle")).toBe("…/home/AGENTS.md");
  });

  test("middle falls back to a plain middle cut when the file name is too long", () => {
    const out = truncateText("a/very-long-file-name.rs", 10, "middle");
    expect([...out]).toHaveLength(10);
    expect(out).toContain("…");
  });

  test("styled runs keep their style and a path-styled run loses directories first", () => {
    const runs = [
      { t: "Edited ", s: "muted" },
      { t: "crates/term/src/cell.rs", s: "path" },
    ];
    expect(truncateRuns(runs, 20, "middle")).toEqual([
      { t: "Edited ", s: "muted" },
      { t: "…/src/cell.rs", s: "path" },
    ]);
    expect(truncateRuns([{ t: "abcdefghij", s: "info" }], 5, "end")).toEqual([{ t: "abcd…", s: "info" }]);
  });
});

describe("cellText and rowCopyText", () => {
  test("reads plain, structured and metric cells", () => {
    expect(cellText("abc")).toBe("abc");
    expect(cellText([{ t: "a" }, { t: "b" }])).toBe("ab");
    expect(cellText({ text: "api", dot: "success" })).toBe("api");
    expect(cellText({ badge: { text: "ok" } })).toBe("ok");
    expect(cellText({ button: { text: "Deploy", act: "deploy" } })).toBe("Deploy");
    expect(cellText({ spark: { values: [1] } })).toBe("");
    expect(cellText({ meter: { value: 0.72 } })).toBe("72%");
    expect(
      cellText({
        meter: {
          parts: [
            { value: 0.42, label: "used" },
            { value: 0.08, label: "cache" },
          ],
        },
      }),
    ).toBe("used 42% · cache 8%");
    expect(cellText({ meter: { title: "72% of 2Gi", value: 0.72 } })).toBe("72% of 2Gi");
  });

  test("joins a row's cells tab-separated in column order", () => {
    const cols = [{ id: "name" }, { id: "go" }, { head: "no id" }];
    const row = {
      id: "a",
      cells: {
        name: { text: "api", dot: "success" },
        go: { button: { text: "Deploy", act: "deploy" } },
      },
    };
    expect(rowCopyText(cols, row)).toBe("api\tDeploy");
  });
});

describe("what a row click picks", () => {
  const rows = [{ id: "a" }, { id: "b", disabled: true }, { id: "c" }, { id: "d" }];

  test("a plain click flips the row", () => {
    expect(pickAfterClick(rows, [], null, "a", false)).toEqual(["a"]);
    expect(pickAfterClick(rows, ["a", "c"], null, "a", false)).toEqual(["c"]);
  });

  test("a shift click adds the range from the anchor and skips a disabled row", () => {
    expect(pickAfterClick(rows, ["a"], "a", "d", true)).toEqual(["a", "c", "d"]);
  });

  test("a shift click whose anchor row is gone acts as a plain click", () => {
    expect(pickAfterClick(rows, ["a"], "gone", "c", true)).toEqual(["a", "c"]);
    expect(pickAfterClick(rows, ["c"], "gone", "c", true)).toEqual([]);
  });

  test("an empty disabled reason does not disable a row", () => {
    expect(rowDisabled({ id: "x", disabled: "" })).toBe(false);
    expect(rowDisabled({ id: "x", disabled: "Locked" })).toBe(true);
  });
});
