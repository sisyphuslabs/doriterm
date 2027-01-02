import { describe, expect, test } from "bun:test";
import { capRowLines, countProp, rowLineHasContent, rowsCols } from "./row-lines.ts";
import {
  checklistMode,
  checklistProgress,
  doneItemIds,
  hudSummary,
  newlyDone,
  normalizeChecklistStatus,
  parseChecklistPhases,
  phaseComplete,
  phaseFolded,
  phaseProgress,
  reminderCountLabel,
  reminderItems,
  type ChecklistPhase,
} from "./checklist-items.ts";
import {
  excerptGutterWidth,
  excerptLines,
  firstAppFrame,
  frameAtLine,
  frameGroups,
  frameListAt,
  frameLocation,
  framePosition,
  libraryRunStart,
  parseStackError,
  parseStackFrames,
  selectedIndex,
  splitFramePath,
  stackVariant,
  traceHeadline,
  traceText,
} from "./stack-frames.ts";
import { parseSuggestionItems, suggestionKeycap, suggestionKeycaps, suggestionVariant } from "./suggestion-items.ts";

describe("countProp", () => {
  test("reads non-negative numbers, truncating fractions and clamping", () => {
    expect(countProp(0)).toBe(0);
    expect(countProp(12)).toBe(12);
    expect(countProp(2.9)).toBe(2);
    expect(countProp(5_000_000_000)).toBe(4_294_967_295);
  });

  test("ignores negative, non-finite and non-numeric values", () => {
    expect(countProp(-1)).toBeUndefined();
    expect(countProp(Number.NaN)).toBeUndefined();
    expect(countProp(Number.POSITIVE_INFINITY)).toBeUndefined();
    expect(countProp("12")).toBeUndefined();
    expect(countProp(undefined)).toBeUndefined();
  });
});

describe("rowsCols", () => {
  test("defaults to eighty, floors at one and caps at 65535", () => {
    expect(rowsCols(undefined)).toBe(80);
    expect(rowsCols("wide")).toBe(80);
    expect(rowsCols(40)).toBe(40);
    expect(rowsCols(0)).toBe(1);
    expect(rowsCols(-5)).toBe(80);
    expect(rowsCols(40.9)).toBe(40);
    expect(rowsCols(70_000)).toBe(65_535);
  });
});

describe("rowLineHasContent", () => {
  test("treats empty lines, bare CR and SGR-only lines as empty", () => {
    expect(rowLineHasContent("")).toBe(false);
    expect(rowLineHasContent("\r")).toBe(false);
    expect(rowLineHasContent("\u001b[0m")).toBe(false);
    expect(rowLineHasContent("\u001b[1;31m\u001b[m")).toBe(false);
    expect(rowLineHasContent("\u001b[38;2;1;2;3m")).toBe(false);
  });

  test("counts spaces, text, non-SGR escapes and unterminated non-SGR CSI as content", () => {
    expect(rowLineHasContent(" ")).toBe(true);
    expect(rowLineHasContent("a")).toBe(true);
    expect(rowLineHasContent("\u001b[0m x")).toBe(true);
    expect(rowLineHasContent("\u001b[2K")).toBe(true);
    expect(rowLineHasContent("\u001b[?25l")).toBe(true);
    expect(rowLineHasContent("\u001b]8;;https://x\u001b\\")).toBe(true);
  });
});

describe("capRowLines", () => {
  test("keeps at most two empty lines in a row", () => {
    expect(capRowLines(["", "", "", "", "", "a"])).toEqual(["", "", "a"]);
    expect(capRowLines(["a", "", "", "", "b"])).toEqual(["a", "", "", "b"]);
    expect(capRowLines(["", "a", "", "", "", "b", "", "", "", ""])).toEqual(["", "a", "", "", "b", "", ""]);
  });

  test("counts SGR-only lines as empty and a line of spaces as content", () => {
    expect(capRowLines(["\u001b[1m", "\u001b[m", "\u001b[31m", "b"])).toEqual(["\u001b[1m", "\u001b[m", "b"]);
    expect(capRowLines(["a", "", " ", "", "", "b"])).toEqual(["a", "", " ", "", "", "b"]);
  });

  test("leaves short runs and empty input alone", () => {
    expect(capRowLines([])).toEqual([]);
    expect(capRowLines(["", ""])).toEqual(["", ""]);
    expect(capRowLines(["a", "b"])).toEqual(["a", "b"]);
  });
});

describe("checklist statuses and parsing", () => {
  test("normalizes the five statuses and maps anything else to pending", () => {
    expect(normalizeChecklistStatus("pending")).toBe("pending");
    expect(normalizeChecklistStatus("active")).toBe("active");
    expect(normalizeChecklistStatus("done")).toBe("done");
    expect(normalizeChecklistStatus("dropped")).toBe("dropped");
    expect(normalizeChecklistStatus("blocked")).toBe("blocked");
    expect(normalizeChecklistStatus("running")).toBe("pending");
    expect(normalizeChecklistStatus(undefined)).toBe("pending");
    expect(normalizeChecklistStatus(3)).toBe("pending");
  });

  test("reads modes, defaulting unknown values to full", () => {
    expect(checklistMode("full")).toBe("full");
    expect(checklistMode("hud")).toBe("hud");
    expect(checklistMode("reminder")).toBe("reminder");
    expect(checklistMode("other")).toBe("full");
    expect(checklistMode(undefined)).toBe("full");
  });

  test("keeps phases and items with an id, skipping invalid entries", () => {
    const phases = parseChecklistPhases([
      null,
      "x",
      {
        id: "ship",
        title: "Ship",
        collapsed: false,
        items: [
          { id: "a", text: "A", status: "done", note: "ok" },
          { text: "no id", status: "done" },
          { id: "b", text: "B", status: "weird" },
          "bad item",
        ],
      },
      { title: "No id", items: [{ id: "c", status: "blocked" }], collapsed: "yes" },
    ]);
    expect(phases).toHaveLength(2);
    expect(phases[0]).toEqual({
      id: "ship",
      title: "Ship",
      collapsed: false,
      items: [
        { id: "a", text: "A", status: "done", note: "ok" },
        { id: "b", text: "B", status: "pending", note: undefined },
      ],
    });
    expect(phases[1]).toMatchObject({
      id: "",
      title: "No id",
      collapsed: undefined,
      items: [{ id: "c", status: "blocked" }],
    });
    expect(parseChecklistPhases("not phases")).toEqual([]);
  });
});

describe("checklist progress", () => {
  const build: ChecklistPhase = {
    id: "build",
    title: "Build",
    collapsed: undefined,
    items: [
      { id: "b1", text: "B1", status: "done", note: undefined },
      { id: "b2", text: "B2", status: "dropped", note: undefined },
    ],
  };
  const ship: ChecklistPhase = {
    id: "ship",
    title: "Ship",
    collapsed: undefined,
    items: [
      { id: "s1", text: "S1", status: "active", note: undefined },
      { id: "s2", text: "S2", status: "pending", note: undefined },
      { id: "s3", text: "S3", status: "blocked", note: undefined },
    ],
  };
  const internal: ChecklistPhase = { id: "empty", title: "Empty", collapsed: undefined, items: [] };
  const phases: readonly ChecklistPhase[] = [build, ship, internal];

  test("counts done and dropped as done, over every item as total", () => {
    expect(phaseProgress(build)).toEqual({ done: 2, total: 2 });
    expect(phaseProgress(ship)).toEqual({ done: 0, total: 3 });
    expect(phaseProgress(internal)).toEqual({ done: 0, total: 0 });
    expect(checklistProgress(phases)).toEqual({ done: 2, total: 5 });
  });

  test("a phase is complete only when non-empty and everything is done or dropped", () => {
    expect(phaseComplete(build)).toBe(true);
    expect(phaseComplete(ship)).toBe(false);
    expect(phaseComplete(internal)).toBe(false);
  });

  test("completed phases fold by default, collapsed overrides, and a local fold wins", () => {
    expect(phaseFolded(build, new Map())).toBe(true);
    expect(phaseFolded(ship, new Map())).toBe(false);
    expect(phaseFolded(internal, new Map())).toBe(false);
    expect(phaseFolded({ ...build, collapsed: false }, new Map())).toBe(false);
    expect(phaseFolded({ ...ship, collapsed: true }, new Map())).toBe(true);
    expect(phaseFolded(build, new Map([["build", false]]))).toBe(false);
    expect(phaseFolded(ship, new Map([["ship", true]]))).toBe(true);
  });

  test("reminder lists only open statuses in order and labels its count", () => {
    expect(reminderItems(phases).map((item) => item.id)).toEqual(["s1", "s2", "s3"]);
    expect(reminderCountLabel(0)).toBe("0 todos still open");
    expect(reminderCountLabel(1)).toBe("1 todo still open");
    expect(reminderCountLabel(4)).toBe("4 todos still open");
  });

  test("hud picks the first active item, else the first pending, else All done or Todos", () => {
    const active = hudSummary(phases);
    expect(active.item?.id).toBe("s1");
    expect(active.words).toBe("S1");
    expect(active).toMatchObject({ done: 2, total: 5 });

    const pendingOnly = hudSummary(
      parseChecklistPhases([
        {
          items: [
            { id: "x", status: "done" },
            { id: "y", status: "pending" },
            { id: "z", status: "active" },
          ],
        },
      ]),
    );
    expect(pendingOnly.item?.id).toBe("z");

    const pending = hudSummary(
      parseChecklistPhases([
        {
          items: [
            { id: "p1", status: "blocked" },
            { id: "p2", status: "pending" },
          ],
        },
      ]),
    );
    expect(pending.item?.id).toBe("p2");

    const allDone = hudSummary(
      parseChecklistPhases([
        {
          items: [
            { id: "d", status: "done" },
            { id: "x", status: "dropped" },
          ],
        },
      ]),
    );
    expect(allDone.item).toBeUndefined();
    expect(allDone.words).toBe("All done");

    const blocked = hudSummary(parseChecklistPhases([{ items: [{ id: "b", status: "blocked" }] }]));
    expect(blocked.item).toBeUndefined();
    expect(blocked.words).toBe("Todos");

    const spans = hudSummary(
      parseChecklistPhases([
        { items: [{ id: "s", status: "active", text: [{ t: "Fix " }, { t: "lint", s: "strong" }] }] },
      ]),
    );
    expect(spans.words).toBe("Fix lint");
  });

  test("tracks freshly done items once they turn done after the first draw", () => {
    const before = parseChecklistPhases([{ items: [{ id: "a", status: "active" }] }]);
    const after = parseChecklistPhases([
      {
        items: [
          { id: "a", status: "done" },
          { id: "b", status: "done" },
        ],
      },
    ]);
    expect(doneItemIds(before)).toEqual(new Set());
    expect(doneItemIds(after)).toEqual(new Set(["a", "b"]));
    expect(newlyDone(new Set(), after, false)).toEqual(new Set());
    expect(newlyDone(new Set(), after, true)).toEqual(new Set(["a", "b"]));
    expect(newlyDone(new Set(["a"]), after, true)).toEqual(new Set(["b"]));
    expect(newlyDone(new Set(["a", "b"]), after, true)).toEqual(new Set());
  });
});

describe("suggestions", () => {
  test("variants default to chips", () => {
    expect(suggestionVariant("rows")).toBe("rows");
    expect(suggestionVariant("cards")).toBe("cards");
    expect(suggestionVariant("chips")).toBe("chips");
    expect(suggestionVariant("other")).toBe("chips");
    expect(suggestionVariant(undefined)).toBe("chips");
  });

  test("formats keycaps by Tern's rules", () => {
    expect(suggestionKeycap("cmd")).toBe("⌘");
    expect(suggestionKeycap("Command")).toBe("⌘");
    expect(suggestionKeycap("ctrl")).toBe("⌃");
    expect(suggestionKeycap("alt")).toBe("⌥");
    expect(suggestionKeycap("shift")).toBe("⇧");
    expect(suggestionKeycap("enter")).toBe("⏎");
    expect(suggestionKeycap("esc")).toBe("esc");
    expect(suggestionKeycap("space")).toBe("space");
    expect(suggestionKeycap("up")).toBe("↑");
    expect(suggestionKeycap("f12")).toBe("F12");
    expect(suggestionKeycap("r")).toBe("R");
    expect(suggestionKeycap("tab")).toBe("⇥");
    expect(suggestionKeycap("foo")).toBe("foo");
  });

  test("parses valid items, skipping ones without text and keeping original indexes", () => {
    const items = parseSuggestionItems([
      { id: "skip" },
      { text: "" },
      null,
      { text: "Explain", detail: "why", icon: "bug" },
      { id: "lint", text: "Fix lint", detail: "", icon: "", keys: ["cmd", "r", 4] },
      { id: "", text: "Test", keys: [] },
      { id: "n", text: "Last", keys: "cmd" },
    ]);
    expect(items).toEqual([
      {
        index: 3,
        id: "Explain",
        text: "Explain",
        detail: "why",
        icon: "bug",
        keys: undefined,
      },
      {
        index: 4,
        id: "lint",
        text: "Fix lint",
        detail: undefined,
        icon: undefined,
        keys: ["cmd", "r"],
      },
      { index: 5, id: "Test", text: "Test", detail: undefined, icon: undefined, keys: [] },
      { index: 6, id: "n", text: "Last", detail: undefined, icon: undefined, keys: undefined },
    ]);
    expect(parseSuggestionItems("nope")).toEqual([]);
  });

  test("uses an item's own keys, else numbers one through nine by original index", () => {
    expect(suggestionKeycaps(["cmd", "r"], 0)).toEqual(["⌘", "R"]);
    expect(suggestionKeycaps([], 0)).toEqual([]);
    expect(suggestionKeycaps(undefined, 0)).toEqual(["1"]);
    expect(suggestionKeycaps(undefined, 8)).toEqual(["9"]);
    expect(suggestionKeycaps(undefined, 9)).toEqual([]);
    expect(suggestionKeycaps(undefined, 12)).toEqual([]);
  });
});

describe("stacktrace data", () => {
  const error = { type: "TypeError", message: "Cannot read x" };

  test("variants default to frames", () => {
    expect(stackVariant("split")).toBe("split");
    expect(stackVariant("mono")).toBe("mono");
    expect(stackVariant("frames")).toBe("frames");
    expect(stackVariant("other")).toBe("frames");
    expect(stackVariant(undefined)).toBe("frames");
  });

  test("reads error fields and builds the headline from what is present", () => {
    expect(parseStackError({ type: "Error", message: "boom" })).toEqual({ type: "Error", message: "boom" });
    expect(parseStackError(undefined)).toEqual({ type: "", message: "" });
    expect(traceHeadline({ type: "Error", message: "boom" })).toBe("Error: boom");
    expect(traceHeadline({ type: "Error", message: "" })).toBe("Error");
    expect(traceHeadline({ type: "", message: "boom" })).toBe("boom");
    expect(traceHeadline({ type: "", message: "" })).toBe("");
  });

  test("parses frames, defaults fields, truncates counts and keeps excerpts", () => {
    const frames = parseStackFrames([
      null,
      "bad",
      {
        fn: "resolveUser",
        file: "src/session.ts",
        line: 42.9,
        col: 13,
        code: {
          start: 0,
          line: 41,
          lines: ["one", 7, "three"],
        },
      },
      {
        file: "node_modules/x.js",
        line: -2,
        col: "5",
        app: false,
        code: { start: 10, lines: [] },
      },
      { fn: "main", app: "no" },
    ]);
    expect(frames).toHaveLength(3);
    expect(frames[0]).toEqual({
      fn: "resolveUser",
      file: "src/session.ts",
      line: 42,
      col: 13,
      app: true,
      code: { start: 1, lines: ["one", "", "three"], mark: 41 },
    });
    expect(frames[1]).toEqual({
      fn: "",
      file: "node_modules/x.js",
      line: undefined,
      col: undefined,
      app: false,
      code: undefined,
    });
    expect(frames[2]).toEqual({
      fn: "main",
      file: "",
      line: undefined,
      col: undefined,
      app: true,
      code: undefined,
    });
  });

  test("splits a frame path into a directory with its slash and the file name", () => {
    expect(splitFramePath("src/auth/session.ts")).toEqual({ dir: "src/auth/", name: "session.ts" });
    expect(splitFramePath("session.ts")).toEqual({ dir: "", name: "session.ts" });
    expect(splitFramePath("/Users/x/a.ts")).toEqual({ dir: "/Users/x/", name: "a.ts" });
    expect(splitFramePath("/a.ts")).toEqual({ dir: "", name: "a.ts" });
    expect(splitFramePath("a/b/")).toEqual({ dir: "a/b/", name: "" });
    expect(splitFramePath("")).toEqual({ dir: "", name: "" });
  });

  test("formats positions, locations, list labels and at-lines", () => {
    const [frame] = parseStackFrames([{ fn: "resolveUser", file: "src/auth/session.ts", line: 42, col: 13 }]);
    const [noCol] = parseStackFrames([{ fn: "Layer.handle", file: "x/y.js", line: 95 }]);
    const [bare] = parseStackFrames([{ file: "a.ts" }]);
    if (frame === undefined || noCol === undefined || bare === undefined) {
      throw new Error("missing frame fixture");
    }
    expect(framePosition(frame, false)).toBe(":42");
    expect(framePosition(frame, true)).toBe(":42:13");
    expect(framePosition(noCol, true)).toBe(":95");
    expect(framePosition(bare, true)).toBe("");
    expect(frameLocation(frame)).toBe("src/auth/session.ts:42:13");
    expect(frameLocation(bare)).toBe("a.ts");
    expect(frameListAt(frame)).toBe("session.ts:42");
    expect(frameListAt(bare)).toBe("a.ts");
    expect(frameAtLine(frame)).toBe("at resolveUser (src/auth/session.ts:42:13)");
    expect(frameAtLine(noCol)).toBe("at Layer.handle (x/y.js:95)");
    expect(frameAtLine(bare)).toBe("at a.ts");
    expect(frameAtLine({ ...bare, file: "", fn: "" })).toBe("at ");
  });

  test("copies the whole trace with the headline and indented at-lines", () => {
    const frames = parseStackFrames([
      { fn: "resolveUser", file: "src/auth/session.ts", line: 42, col: 13 },
      { fn: "Layer.handle", file: "node_modules/express/lib/router/layer.js", line: 95, col: 5 },
    ]);
    expect(traceText(error, frames)).toBe(
      [
        "TypeError: Cannot read x",
        "    at resolveUser (src/auth/session.ts:42:13)",
        "    at Layer.handle (node_modules/express/lib/router/layer.js:95:5)",
      ].join("\n"),
    );
    expect(traceText({ type: "E", message: "" }, frames.slice(0, 1))).toBe(
      "E\n    at resolveUser (src/auth/session.ts:42:13)",
    );
    expect(traceText({ type: "", message: "" }, frames.slice(0, 1))).toBe(
      "    at resolveUser (src/auth/session.ts:42:13)",
    );
    expect(traceText(error, [])).toBe("TypeError: Cannot read x");
  });

  test("groups consecutive library frames into folds and leaves app frames single", () => {
    const frames = parseStackFrames([
      { fn: "a", app: true },
      { fn: "l1", app: false },
      { fn: "l2", app: false },
      { fn: "b", app: true },
      { fn: "l3", app: false },
      { fn: "c", app: true },
    ]);
    expect(frameGroups(frames)).toEqual([
      { kind: "frame", index: 0 },
      { kind: "fold", start: 1, end: 3 },
      { kind: "frame", index: 3 },
      { kind: "fold", start: 4, end: 5 },
      { kind: "frame", index: 5 },
    ]);
    expect(frameGroups([])).toEqual([]);
    expect(frameGroups(parseStackFrames([{ app: false }, { app: false }]))).toEqual([
      { kind: "fold", start: 0, end: 2 },
    ]);
  });

  test("finds the first app frame, the library run start, and resolves selection", () => {
    const frames = parseStackFrames([
      { fn: "l1", app: false },
      { fn: "l2", app: false },
      { fn: "a", app: true },
      { fn: "a2", app: true },
      { fn: "l3", app: false },
    ]);
    expect(firstAppFrame(frames)).toBe(2);
    expect(firstAppFrame(parseStackFrames([{ app: false }]))).toBe(0);
    expect(firstAppFrame([])).toBe(0);
    expect(libraryRunStart(frames, 0)).toBe(0);
    expect(libraryRunStart(frames, 1)).toBe(0);
    expect(libraryRunStart(frames, 2)).toBeUndefined();
    expect(libraryRunStart(frames, 4)).toBe(4);
    expect(libraryRunStart(frames, -1)).toBeUndefined();
    expect(libraryRunStart(frames, 5)).toBeUndefined();

    expect(selectedIndex(undefined, undefined, frames)).toBe(2);
    expect(selectedIndex(1, undefined, frames)).toBe(1);
    expect(selectedIndex(1, 4, frames)).toBe(4);
    expect(selectedIndex(3, 0, frames)).toBe(0);
    expect(selectedIndex(99, undefined, frames)).toBe(2);
    expect(selectedIndex(-1, undefined, frames)).toBe(2);
    expect(selectedIndex(1.9, undefined, frames)).toBe(2);
    expect(selectedIndex(undefined, 99, frames)).toBe(2);
    expect(selectedIndex(undefined, undefined, [])).toBe(0);
  });

  test("marks the error line in excerpts and measures the gutter", () => {
    const excerpt = { start: 39, lines: ["a", "b", "c", "d", "e"], mark: 42 };
    expect(excerptLines(excerpt)).toEqual([
      { number: 39, text: "a", error: false },
      { number: 40, text: "b", error: false },
      { number: 41, text: "c", error: false },
      { number: 42, text: "d", error: true },
      { number: 43, text: "e", error: false },
    ]);
    expect(excerptGutterWidth(excerpt)).toBe(2);
    expect(excerptGutterWidth({ start: 1, lines: ["a"], mark: undefined })).toBe(1);
    expect(excerptLines({ start: 1, lines: ["a"], mark: undefined })[0]?.error).toBe(false);
    expect(excerptGutterWidth({ start: 1, lines: [], mark: undefined })).toBe(1);
  });
});
