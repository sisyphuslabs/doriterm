import { describe, expect, test } from "bun:test";
import { clampPage, moreState, pageWindow, pagerPageCount, pagerRange } from "./pages.ts";
import { foldCrumbs } from "./breadcrumb.tsx";
import { allMenuItems, chosenMarks, keysText, parseMenuEntries } from "./menu-items.ts";
import { parseNavItems } from "./nav-items.ts";

describe("chosenMarks", () => {
  const entries = parseMenuEntries([
    { id: "wrap", checked: true },
    {
      id: "view",
      items: [
        { id: "list", radio: "view", checked: true },
        { id: "grid", radio: "view" },
      ],
    },
    { id: "asc", radio: "order", checked: true },
    { id: "copy" },
  ]);
  const items = new Map(allMenuItems(entries).map((item) => [item.id, item]));
  const choose = (id: string) => {
    const item = items.get(id);
    if (item === undefined) throw new Error(id);
    return chosenMarks(entries, item, (other) => other.checked === true);
  };

  test("a checkbox turns only itself", () => {
    expect(choose("wrap")).toEqual({ checked: false, marks: { wrap: false, list: true, grid: false, asc: true } });
  });

  test("a radio item turns off its own group only, also inside a submenu", () => {
    expect(choose("grid")).toEqual({ checked: true, marks: { wrap: true, list: false, grid: true, asc: true } });
  });

  test("a plain item leaves every mark alone", () => {
    expect(choose("copy")).toBeUndefined();
  });
});

describe("clampPage", () => {
  test("clamps a page into one through the page count", () => {
    expect(clampPage(0, 26)).toBe(1);
    expect(clampPage(-5, 26)).toBe(1);
    expect(clampPage(1, 26)).toBe(1);
    expect(clampPage(13, 26)).toBe(13);
    expect(clampPage(26, 26)).toBe(26);
    expect(clampPage(30, 26)).toBe(26);
  });

  test("rounds down fractions and treats a missing or non-finite page as one", () => {
    expect(clampPage(3.9, 26)).toBe(3);
    expect(clampPage(undefined, 26)).toBe(1);
    expect(clampPage(Number.NaN, 26)).toBe(1);
    expect(clampPage(Number.POSITIVE_INFINITY, 26)).toBe(1);
    expect(clampPage(5, 0)).toBe(1);
  });
});

describe("pagerPageCount", () => {
  test("uses pages when given, falling back when it is zero or absent", () => {
    expect(pagerPageCount(26, 312, 50)).toBe(26);
    expect(pagerPageCount(0, 312, 50)).toBe(7);
    expect(pagerPageCount(undefined, 312, 50)).toBe(7);
  });

  test("rounds total divided by size up, and defaults to one page without counts", () => {
    expect(pagerPageCount(undefined, 312, 12)).toBe(26);
    expect(pagerPageCount(undefined, 0, 50)).toBe(1);
    expect(pagerPageCount(undefined, 312, undefined)).toBe(1);
    expect(pagerPageCount(undefined, undefined, undefined)).toBe(1);
    expect(pagerPageCount(0, undefined, 50)).toBe(1);
  });
});

describe("pageWindow", () => {
  test("shows every page when there are seven or fewer", () => {
    expect(pageWindow(1, 1)).toEqual([1]);
    expect(pageWindow(2, 3)).toEqual([1, 2, 3]);
    expect(pageWindow(4, 7)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  test("keeps seven slots past seven pages, with the first, the last and the current page's neighbors", () => {
    expect(pageWindow(1, 26)).toEqual([1, 2, 3, 4, 5, "gap", 26]);
    expect(pageWindow(3, 26)).toEqual([1, 2, 3, 4, 5, "gap", 26]);
    expect(pageWindow(4, 26)).toEqual([1, 2, 3, 4, 5, "gap", 26]);
    expect(pageWindow(5, 26)).toEqual([1, "gap", 4, 5, 6, "gap", 26]);
    expect(pageWindow(13, 26)).toEqual([1, "gap", 12, 13, 14, "gap", 26]);
    expect(pageWindow(22, 26)).toEqual([1, "gap", 21, 22, 23, "gap", 26]);
    expect(pageWindow(23, 26)).toEqual([1, "gap", 22, 23, 24, 25, 26]);
    expect(pageWindow(26, 26)).toEqual([1, "gap", 22, 23, 24, 25, 26]);
  });

  test("handles eight pages, huge counts, and clamps the current page", () => {
    expect(pageWindow(4, 8)).toEqual([1, 2, 3, 4, 5, "gap", 8]);
    expect(pageWindow(5, 8)).toEqual([1, "gap", 4, 5, 6, 7, 8]);
    expect(pageWindow(263, 525)).toEqual([1, "gap", 262, 263, 264, "gap", 525]);
    expect(pageWindow(99, 26)).toEqual([1, "gap", 22, 23, 24, 25, 26]);
    for (const page of [1, 2, 4, 5, 13, 22, 23, 26]) expect(pageWindow(page, 26)).toHaveLength(7);
  });
});

describe("pagerRange", () => {
  test("shows the item range for the page", () => {
    expect(pagerRange(2, 26, 312, 12, undefined)).toEqual({ start: 13, end: 24 });
    expect(pagerRange(1, 1, 3, 50, undefined)).toEqual({ start: 1, end: 3 });
    expect(pagerRange(9000, 20972, 1_048_576, 50, undefined)).toEqual({ start: 449_951, end: 450_000 });
  });

  test("spreads total over pages when size is absent", () => {
    expect(pagerRange(3, 26, 312, undefined, 26)).toEqual({ start: 25, end: 36 });
    expect(pagerRange(1, 1, 312, undefined, undefined)).toEqual({ start: 1, end: 312 });
  });

  test("reads empty totals as zero and needs total to show a range", () => {
    expect(pagerRange(1, 1, 0, 50, undefined)).toEqual({ start: 0, end: 0 });
    expect(pagerRange(1, 1, undefined, 50, undefined)).toBeUndefined();
    expect(pagerRange(3, 26, undefined, undefined, 26)).toBeUndefined();
  });
});

describe("moreState", () => {
  test("counts what is left from the loaded pages and offers the rest on the last page", () => {
    expect(moreState(1, 7, 312, 50, undefined)).toEqual({
      done: false,
      offer: 50,
      left: 262,
      pagesLeft: undefined,
    });
    expect(moreState(6, 7, 312, 50, undefined)).toEqual({
      done: false,
      offer: 12,
      left: 12,
      pagesLeft: undefined,
    });
    expect(moreState(7, 7, 312, 50, undefined)).toEqual({
      done: true,
      offer: undefined,
      left: 0,
      pagesLeft: undefined,
    });
    expect(moreState(8, 7, 312, 50, 7)).toEqual({
      done: true,
      offer: undefined,
      left: 0,
      pagesLeft: 0,
    });
  });

  test("keeps offering more without a total and counts pages left when pages are given", () => {
    expect(moreState(1, 4, undefined, undefined, 4)).toEqual({
      done: false,
      offer: undefined,
      left: undefined,
      pagesLeft: 3,
    });
    expect(moreState(4, 4, undefined, undefined, 4)).toEqual({
      done: true,
      offer: undefined,
      left: undefined,
      pagesLeft: 0,
    });
    expect(moreState(1, 1, undefined, 100, undefined)).toEqual({
      done: false,
      offer: 100,
      left: undefined,
      pagesLeft: undefined,
    });
    expect(moreState(1, 1, undefined, undefined, undefined)).toEqual({
      done: false,
      offer: undefined,
      left: undefined,
      pagesLeft: undefined,
    });
    expect(moreState(1, 1, 312, undefined, undefined)).toEqual({
      done: false,
      offer: undefined,
      left: undefined,
      pagesLeft: undefined,
    });
  });
});

describe("foldCrumbs", () => {
  const trail = [1, 2, 3, 4, 5];

  test("never folds without a positive max or when the trail fits", () => {
    expect(foldCrumbs(trail, undefined)).toEqual({ before: trail, folded: [], after: [] });
    expect(foldCrumbs(trail, 0)).toEqual({ before: trail, folded: [], after: [] });
    expect(foldCrumbs(trail, -1)).toEqual({ before: trail, folded: [], after: [] });
    expect(foldCrumbs(trail, "wide")).toEqual({ before: trail, folded: [], after: [] });
    expect(foldCrumbs(trail, 5)).toEqual({ before: trail, folded: [], after: [] });
    expect(foldCrumbs(trail, 10)).toEqual({ before: trail, folded: [], after: [] });
  });

  test("keeps the first crumb and the last max - 1, folding the middle", () => {
    expect(foldCrumbs(trail, 4)).toEqual({ before: [1], folded: [2], after: [3, 4, 5] });
    expect(foldCrumbs(trail, 3)).toEqual({ before: [1], folded: [2, 3], after: [4, 5] });
    expect(foldCrumbs(trail, 2)).toEqual({ before: [1], folded: [2, 3, 4], after: [5] });
  });

  test("keeps only the last crumb when max is one", () => {
    expect(foldCrumbs(trail, 1)).toEqual({ before: [], folded: [1, 2, 3, 4], after: [5] });
  });
});

describe("keysText", () => {
  test("joins modifier glyphs and leaves other keys as written", () => {
    expect(keysText(["cmd", "shift", "C"])).toBe("⌘⇧C");
    expect(keysText(["cmd", "alt", "R"])).toBe("⌘⌥R");
    expect(keysText("enter")).toBe("↵");
    expect(keysText("cmd+L")).toBe("cmd+L");
    expect(keysText([])).toBeUndefined();
    expect(keysText("")).toBeUndefined();
  });
});

describe("parseMenuEntries", () => {
  test("parses separators, headers, string actions and item fields", () => {
    const entries = parseMenuEntries([
      "-",
      { header: "Deployment" },
      "open-file",
      {
        id: "follow",
        label: "Follow output",
        icon: "bell",
        keys: ["cmd", "L"],
        detail: "Stream logs",
        checked: false,
      },
      { id: "hidden", hidden: true },
      { id: "sub", items: ["json"] },
      { id: "disabled", disabled: "No access" },
      { id: "delete", danger: true },
      { label: "missing id" },
    ]);
    expect(entries.map((entry) => entry.kind)).toEqual(["separator", "header", "item", "item", "item", "item", "item"]);
    expect(entries[1]).toEqual({ kind: "header", label: "Deployment" });
    const action = entries[2];
    expect(action?.kind === "item" ? action.item : undefined).toMatchObject({
      id: "open-file",
      label: "Open file",
      checked: undefined,
      disabled: false,
    });
    const follow = entries[3];
    expect(follow?.kind === "item" ? follow.item : undefined).toMatchObject({
      id: "follow",
      label: "Follow output",
      icon: "bell",
      keys: "⌘L",
      detail: "Stream logs",
      checked: false,
    });
    const sub = entries[4];
    expect(sub?.kind === "item" ? sub.item.items?.length : 0).toBe(1);
    const disabled = entries[5];
    expect(disabled?.kind === "item" ? disabled.item.disabled : undefined).toBe("No access");
    const danger = entries[6];
    expect(danger?.kind === "item" ? danger.item.danger : undefined).toBe(true);
  });
});

describe("parseNavItems", () => {
  test("skips entries without an id, defaults labels, and parses counts and sub-items", () => {
    const items = parseNavItems([
      { id: "overview" },
      { label: "skipped" },
      {
        id: "deploys",
        label: "Deploys",
        items: [
          { id: "production", detail: 12, icon: "rocket" },
          { label: "skipped sub" },
          { id: "history", detail: "Every release" },
        ],
      },
      { id: "issues", count: 3 },
    ]);
    expect(items.map((item) => item.id)).toEqual(["overview", "deploys", "issues"]);
    expect(items[0]?.label).toBe("overview");
    expect(items[1]?.subs).toEqual([
      { id: "production", label: "production", detail: "12", icon: "rocket" },
      { id: "history", label: "history", detail: "Every release", icon: undefined },
    ]);
    expect(items[2]?.count).toBe("3");
  });
});
