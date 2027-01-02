import { describe, expect, test } from "bun:test";
import { isJsonObject, parseJson, type JsonObject, type JsonValue } from "../json.ts";
import { addTab, editTab, renameSpace, renameTab } from "./document-tabs.ts";
import { docSpaces, tabsOf, tabEntries, spaceEntries } from "./document-entries.ts";
import { moveSpace, moveTab, moveTabToSpace } from "./document-move.ts";
import { readDocument } from "./document.ts";
import { removeSpace, removeTab, removeTabs } from "./document-remove.ts";
import { panesOf, splitPane, terminalBlock, removePane } from "./tree.ts";

// Written by herdr-app 0.1.12 against hc 0.1.17: ⌘D ⌘⇧D ⌘D ⌘⇧D in one tab, a second tab split down then beside a
// herdr-app panel. Only the folder path was replaced.
const FIXTURE = parseJson(await Bun.file(new URL("./fixtures/herdr-app-0.1.12.json", import.meta.url)).text());
/**
 * The same document with herdr-app fields doriface does not use (`gap`, `divider`, `title`) and an unknown key on the
 * document, the space, the tab and every container a deep edit rewrites (the tab root and its three nested containers).
 */
const WITH_FIELDS = parseJson(
  await Bun.file(new URL("./fixtures/herdr-app-0.1.12-fields.json", import.meta.url)).text(),
);

type Step = string | number;

function at(value: JsonValue, ...path: readonly Step[]): JsonValue {
  let here: JsonValue = value;
  for (const step of path) {
    const next: JsonValue | undefined = Array.isArray(here)
      ? here[Number(step)]
      : isJsonObject(here)
        ? here[String(step)]
        : undefined;
    if (next === undefined) throw new Error(`nothing at ${path.join(".")}`);
    here = next;
  }
  return here;
}

/** A copy of `value` with the field at `path` set to `to` (or removed when `to` is undefined). */
function setAt(value: JsonValue, path: readonly Step[], to: JsonValue | undefined): JsonValue {
  const [step, ...rest] = path;
  if (step === undefined) return to ?? null;
  if (Array.isArray(value)) {
    return value.map((item: JsonValue, index: number) => (index === Number(step) ? setAt(item, rest, to) : item));
  }
  if (!isJsonObject(value)) throw new Error(`cannot step into ${JSON.stringify(value)}`);
  const key = String(step);
  if (rest.length === 0 && to === undefined)
    return Object.fromEntries(Object.entries(value).filter(([k]) => k !== key));
  const entries = Object.entries(value).map(([k, v]): [string, JsonValue] => [k, k === key ? setAt(v, rest, to) : v]);
  return key in value ? Object.fromEntries(entries) : { ...value, [key]: setAt({}, rest, to) };
}

function ok(value: JsonValue): JsonObject {
  const read = readDocument(value);
  if (read.kind !== "ok") throw new Error(`not readable: ${JSON.stringify(read)}`);
  return read.doc;
}

const TAB = "tbff1e9c7fe9d99f6cd247be825a5da61a";
const FIRST = "p5de884413ed6ec6e525cea922cedfd72";
const DEEPEST = "p986c8fa4187d4d895e540c2850573fac";
const FIRST_PATH = ["spaces", 0, "tabs", 0, "root", "children", 0] as const;
const DEEP_COLUMN = ["spaces", 0, "tabs", 0, "root", "children", 1, "children", 1, "children", 1] as const;

const splitRight = (doc: JsonObject, target: string): JsonObject => {
  const edited = editTab(doc, TAB, (root) => splitPane(root, target, "row", terminalBlock("pnew", "t8"), "snew"));
  if (edited === null) throw new Error("the split was refused");
  return edited;
};

describe("the herdr-app document", () => {
  test("reads every tab of a document herdr-app wrote, with its panes in tree order", () => {
    const tabs = tabsOf(ok(FIXTURE));
    expect(tabs.map((tab) => [tab.id, tab.name])).toEqual([
      [TAB, ""],
      ["tb75ab417b08a576fc183e9e363e046aab", "build"],
    ]);
    expect(panesOf(tabs[0]?.root ?? {}).map((pane) => pane.terminal)).toEqual(["t1", "t2", "t3", "t4", "t5"]);
    expect(panesOf(tabs[1]?.root ?? {}).map((pane) => [pane.terminal, pane.mod])).toEqual([
      ["t6", null],
      ["t7", null],
      [null, "files"],
    ]);
  });

  test("an edit rewrites only the path to the edited node and keeps every other byte", () => {
    const doc = ok(FIXTURE);
    const edited = splitRight(doc, DEEPEST);
    // Untouched siblings are the very objects that were read, so they serialize exactly as herdr-app wrote them.
    expect(at(edited, "spaces", 0, "tabs", 1)).toBe(at(doc, "spaces", 0, "tabs", 1));
    expect(at(edited, ...FIRST_PATH)).toBe(at(doc, ...FIRST_PATH));
    expect(at(edited, ...DEEP_COLUMN, "children", 0)).toBe(at(doc, ...DEEP_COLUMN, "children", 0));
    expect(at(edited, ...DEEP_COLUMN, "children", 1, "children", 0)).toBe(at(doc, ...DEEP_COLUMN, "children", 1));
    const wrapped = {
      children: [at(doc, ...DEEP_COLUMN, "children", 1), { content: { terminal: "t8" }, id: "pnew", type: "block" }],
      id: "snew",
      type: "row",
    };
    expect(JSON.stringify(edited)).toBe(JSON.stringify(setAt(FIXTURE, [...DEEP_COLUMN, "children", 1], wrapped)));
  });

  test("a deep split keeps every field of the document, space, tab and containers it rewrites, byte for byte", () => {
    const edited = splitRight(ok(WITH_FIELDS), DEEPEST);
    const wrapped = {
      children: [
        at(WITH_FIELDS, ...DEEP_COLUMN, "children", 1),
        { content: { terminal: "t8" }, id: "pnew", type: "block" },
      ],
      id: "snew",
      type: "row",
    };
    expect(JSON.stringify(edited)).toBe(JSON.stringify(setAt(WITH_FIELDS, [...DEEP_COLUMN, "children", 1], wrapped)));
  });

  test("closing a pane of a three-pane row keeps every field of that row, the tab, the space and the document", () => {
    const split = splitRight(ok(WITH_FIELDS), FIRST);
    const edited = editTab(split, TAB, (root) => removePane(root, "pnew"));
    if (edited === null) throw new Error("the close was refused");
    const ROOT = ["spaces", 0, "tabs", 0, "root"] as const;
    for (const key of ["gap", "divider", "title", "x-future"]) {
      expect(at(edited, ...ROOT, key)).toEqual(at(WITH_FIELDS, ...ROOT, key));
    }
    expect(JSON.stringify(at(edited, ...ROOT, "children", 1))).toBe(
      JSON.stringify(at(WITH_FIELDS, ...ROOT, "children", 1)),
    );
  });

  test("closing a deep pane keeps every field of the containers above the one that collapses, the tab, space and document", () => {
    const edited = editTab(ok(WITH_FIELDS), TAB, (root) => removePane(root, DEEPEST));
    if (edited === null) throw new Error("the close was refused");
    const kept = ["gap", "divider", "title", "x-future"] as const;
    const fields = (path: readonly Step[]) => kept.map((key) => at(edited, ...path, key));
    const read = (path: readonly Step[]) => kept.map((key) => at(WITH_FIELDS, ...path, key));
    const ROOT = ["spaces", 0, "tabs", 0, "root"] as const;
    for (const path of [ROOT, [...ROOT, "children", 1], [...ROOT, "children", 1, "children", 1]]) {
      expect(fields(path)).toEqual(read(path));
    }
    for (const path of [[], ["spaces", 0], ["spaces", 0, "tabs", 0]] as const) {
      expect(at(edited, ...path, "x-future")).toEqual({ added: "later" });
    }
  });

  test("splitting along the parent's own axis adds a sibling and halves the target's share, as herdr-app does", () => {
    const children = at(splitRight(ok(FIXTURE), FIRST), "spaces", 0, "tabs", 0, "root", "children");
    if (!Array.isArray(children)) throw new Error("no children");
    expect(children.map((child: JsonValue) => [at(child, "id"), at(child, "size")])).toEqual([
      [FIRST, { weight: 0.25 }],
      ["pnew", { weight: 0.25 }],
      ["s94e4cc5415d3de326f8d27235ef98c59", { weight: 0.5 }],
    ]);
  });

  test("keeps fields it does not know on the nodes it edits", () => {
    const value = setAt(FIXTURE, [...FIRST_PATH, "border"], { color: "accent", width: 2 });
    expect(at(splitRight(ok(value), FIRST), ...FIRST_PATH, "border")).toEqual({
      color: "accent",
      width: 2,
    });
  });

  test("a document with a node type this version does not know is read-only, never guessed at", () => {
    expect(readDocument(setAt(FIXTURE, [...FIRST_PATH, "type"], "grid"))).toEqual({
      kind: "unreadable",
      reason: 'a layout node of type "grid"',
    });
    expect(readDocument(setAt(FIXTURE, [...FIRST_PATH, "type"], undefined))).toEqual({
      kind: "unreadable",
      reason: "a layout node without a type",
    });
    expect(readDocument({ spaces: 3 })).toEqual({
      kind: "unreadable",
      reason: "spaces is not a list",
    });
  });

  test("a document never written reads as empty", () => {
    expect(readDocument(null)).toEqual({ kind: "empty" });
  });
});

const tab = (id: string): JsonObject => ({ id, name: "", root: { children: [], id, type: "row" } });
const order = (doc: JsonObject | null) => (doc === null ? null : docSpaces(doc).map((space) => [space.id, space.tabs]));
/** The document's space ids, in order, for the space-move tests below. */
const spaceIds = (doc: JsonObject | null) => docSpaces(doc ?? {}).map((space) => space.id);
/** The document's spaces as they are written, so an edited one can be compared by identity. */
const rawSpaces = (doc: JsonObject | null) => {
  const spaces = doc?.["spaces"];
  return Array.isArray(spaces) ? spaces : [];
};

describe("spaces and their tabs' order (#404)", () => {
  const two: JsonObject = {
    spaces: [
      { folder: "/a", id: "spc-a", name: "alpha", tabs: [tab("a1"), tab("a2"), tab("a3")] },
      { folder: "/b", id: "spc-b", name: "", tabs: [tab("b1")] },
    ],
  };

  test("a space is read with its name, folder and tabs in order", () => {
    expect(docSpaces(two)).toEqual([
      { id: "spc-a", name: "alpha", folder: "/a", tabs: ["a1", "a2", "a3"] },
      { id: "spc-b", name: "", folder: "/b", tabs: ["b1"] },
    ]);
  });

  test("a tab goes right after the one named, last when that one is gone, and a new space takes its name", () => {
    expect(order(addTab(two, { id: "spc-a", folder: "" }, tab("n"), "a1"))).toEqual([
      ["spc-a", ["a1", "n", "a2", "a3"]],
      ["spc-b", ["b1"]],
    ]);
    expect(order(addTab(two, { id: "spc-a", folder: "" }, tab("n"), "gone"))?.[0]).toEqual([
      "spc-a",
      ["a1", "a2", "a3", "n"],
    ]);
    const made = addTab(two, { id: "spc-h", folder: "", name: "Home" }, tab("h1"));
    expect(docSpaces(made ?? {}).at(-1)).toEqual({
      id: "spc-h",
      name: "Home",
      folder: "",
      tabs: ["h1"],
    });
  });

  test("a move reorders only its own space's tabs, clamps, and writes nothing when it changes nothing", () => {
    expect(order(moveTab(two, "a3", 0))).toEqual([
      ["spc-a", ["a3", "a1", "a2"]],
      ["spc-b", ["b1"]],
    ]);
    expect(order(moveTab(two, "a1", 9))?.[0]).toEqual(["spc-a", ["a2", "a3", "a1"]]);
    expect([moveTab(two, "a2", 1), moveTab(two, "b1", 3), moveTab(two, "gone", 0)]).toEqual([null, null, null]);
  });

  test("a rename sets only that space's name, keeps its other fields, and writes nothing when it changes nothing", () => {
    const [alpha, beta] = docSpaces(two).map((each) => ({
      folder: each.folder,
      id: each.id,
      name: each.name,
    }));
    const kept: JsonObject = {
      spaces: [
        { ...alpha, extra: 1, tabs: [] },
        { ...beta, tabs: [tab("b1")] },
      ],
    };
    const renamed = renameSpace(kept, "spc-b", "beta");
    const spaces = renamed?.["spaces"];
    expect(Array.isArray(spaces) ? spaces : null).toEqual([
      { folder: "/a", id: "spc-a", name: "alpha", extra: 1, tabs: [] },
      { folder: "/b", id: "spc-b", name: "beta", tabs: [tab("b1")] },
    ]);
    expect(Array.isArray(spaces) ? spaces[0] : null).toBe(Array.isArray(kept["spaces"]) ? kept["spaces"][0] : null);
    expect([renameSpace(two, "spc-a", "alpha"), renameSpace(two, "gone", "x")]).toEqual([null, null]);
  });

  test("a tab rename sets only that tab's name, keeps the other tabs as read, and writes nothing when it changes nothing", () => {
    const renamed = renameTab(two, "a2", "fix login");
    expect(renamed === null ? null : tabsOf(renamed).map((each) => [each.id, each.name])).toEqual([
      ["a1", ""],
      ["a2", "fix login"],
      ["a3", ""],
      ["b1", ""],
    ]);
    const spaces = renamed?.["spaces"];
    expect(Array.isArray(spaces) ? spaces[1] : null).toBe(Array.isArray(two["spaces"]) ? two["spaces"][1] : null);
    expect([renameTab(two, "a1", ""), renameTab(two, "gone", "x")]).toEqual([null, null]);
  });

  test("a closed space leaves with every tab in it, and the other spaces are the objects that were read", () => {
    const closed = removeSpace(two, "spc-a");
    expect(order(closed)).toEqual([["spc-b", ["b1"]]]);
    const spaces = closed?.["spaces"];
    expect(Array.isArray(spaces) ? spaces[0] : null).toBe(Array.isArray(two["spaces"]) ? two["spaces"][1] : null);
    expect(removeSpace(two, "gone")).toBeNull();
  });
});

/** Each space's stored `tabs`, as written. */
const tabsOfSpaces = (doc: JsonObject | null): JsonValue[] =>
  Array.isArray(doc?.["spaces"])
    ? doc["spaces"].map((space) => (isJsonObject(space) ? (space["tabs"] ?? null) : null))
    : [];

describe("closing one entry of several with the same id, or with none (#5388)", () => {
  test("a closed tab takes no other tab with it", () => {
    const one = { name: "one", root: terminalBlock("p1", "t1") };
    const other = { name: "other", root: terminalBlock("p2", "t2") };
    const doc: JsonObject = { spaces: [{ id: "s", name: "s", tabs: [one, other] }] };
    expect(tabsOfSpaces(removeTab(doc, "", tabEntries(doc)[0]?.spot))).toEqual([[other]]);
    const twin = { id: "a", name: "twin", root: terminalBlock("p3", "t3") };
    const twice: JsonObject = { spaces: [{ id: "s", name: "s", tabs: [{ id: "a", name: "first" }, twin] }] };
    expect(tabsOfSpaces(removeTab(twice, "a", tabEntries(twice)[0]?.spot))).toEqual([[twin]]);
  });

  test("a closed space takes no other space with it", () => {
    const first = { name: "first", tabs: [] };
    const second = { name: "second", tabs: [] };
    const doc: JsonObject = { spaces: [first, second] };
    const closed = removeSpace(doc, "", spaceEntries(doc)[0]?.spot);
    expect(closed?.["spaces"]).toEqual([second]);
    expect(Array.isArray(closed?.["spaces"]) ? closed["spaces"][0] : null).toBe(second);
    const twin = { id: "s", name: "twin", tabs: [] };
    const twice: JsonObject = { spaces: [{ id: "s", name: "first", tabs: [] }, twin] };
    expect(removeSpace(twice, "s", spaceEntries(twice)[0]?.spot)?.["spaces"]).toEqual([twin]);
  });
});

describe("a space's place among its machine's spaces (#610)", () => {
  const three: JsonObject = {
    other: { kept: true },
    spaces: [
      { folder: "/a", id: "spc-a", name: "alpha", tabs: [tab("a1")] },
      { extra: 1, folder: "/b", id: "spc-b", name: "beta", tabs: [tab("b1")] },
      { folder: "/c", id: "spc-c", name: "gamma", tabs: [tab("c1")] },
    ],
  };

  test("a space takes the place it moved to, the others keeping their order, as herdr-app's space.move", () => {
    expect(spaceIds(moveSpace(three, "spc-c", 0))).toEqual(["spc-c", "spc-a", "spc-b"]);
    expect(spaceIds(moveSpace(three, "spc-a", 2))).toEqual(["spc-b", "spc-c", "spc-a"]);
    expect(spaceIds(moveSpace(three, "spc-b", 0))).toEqual(["spc-b", "spc-a", "spc-c"]);
  });

  test("an index past either end clamps, and a move that changes nothing or a space that is gone writes nothing", () => {
    expect(spaceIds(moveSpace(three, "spc-b", 9))).toEqual(["spc-a", "spc-c", "spc-b"]);
    expect(spaceIds(moveSpace(three, "spc-b", -3))).toEqual(["spc-b", "spc-a", "spc-c"]);
    expect([moveSpace(three, "spc-b", 1), moveSpace(three, "gone", 0)]).toEqual([null, null]);
  });

  test("the moved space keeps its own fields and tabs, and the spaces it passed are the objects that were read", () => {
    const moved = moveSpace(three, "spc-b", 2);
    expect(rawSpaces(moved)[2]).toEqual({
      extra: 1,
      folder: "/b",
      id: "spc-b",
      name: "beta",
      tabs: [tab("b1")],
    });
    expect(rawSpaces(moved)[0]).toBe(rawSpaces(three)[0]);
    expect(rawSpaces(moved)[1]).toBe(rawSpaces(three)[2]);
    expect(moved?.["other"]).toEqual({ kept: true });
  });
});

describe("moveTabToSpace", () => {
  const two: JsonObject = {
    spaces: [
      { folder: "/a", id: "sa", name: "alpha", tabs: [tab("a1"), tab("a2")] },
      { folder: "/b", id: "sb", name: "beta", tabs: [tab("p1"), tab("b1")] },
    ],
  };

  test("a tab moves to the end of the other space, the rest keeping their order", () => {
    expect(order(moveTabToSpace(two, "a1", "sb"))).toEqual([
      ["sa", ["a2"]],
      ["sb", ["p1", "b1", "a1"]],
    ]);
  });

  test("a pinned tab lands after the target space's pinned tabs, never after its other tabs", () => {
    expect(order(moveTabToSpace(two, "a1", "sb", new Set(["a1", "p1"])))).toEqual([
      ["sa", ["a2"]],
      ["sb", ["p1", "a1", "b1"]],
    ]);
  });

  test("the space a tab leaves goes once it has no tab left", () => {
    const once = moveTabToSpace(two, "a1", "sb");
    expect(order(once === null ? null : moveTabToSpace(once, "a2", "sb"))).toEqual([["sb", ["p1", "b1", "a1", "a2"]]]);
  });

  test("nothing is written for a tab already in that space, or a tab or space that is gone", () => {
    expect(moveTabToSpace(two, "a1", "sa")).toBeNull();
    expect(moveTabToSpace(two, "gone", "sb")).toBeNull();
    expect(moveTabToSpace(two, "a1", "gone")).toBeNull();
  });
});

/** The options object an SDK call stored where a space's name belonged, on two machines (#5378). */
const BAD_NAME: JsonObject = { name: "Lanes", on: "local", space: "Lanes" };

/** The shape of the real document: three good spaces with tabs, a bad space without tabs and one with a tab. */
const REAL: JsonObject = {
  spaces: [
    { folder: "/home/me", id: "spce1369084a", name: "", tabs: [] },
    { folder: "", id: "sp-good-1", name: "Lanes", tabs: [tab("g1")] },
    { folder: "", id: "sp-good-2", name: "Standing", tabs: [tab("g2")] },
    { folder: "", id: "sp-good-3", name: "To Close", tabs: [tab("g3")] },
    { folder: "", id: "sp-bad-empty", name: BAD_NAME, tabs: [] },
    {
      folder: 42,
      id: "sp-bad-full",
      name: BAD_NAME,
      tabs: [{ id: "bt", name: BAD_NAME, root: { children: [], id: "bt", type: "row" } }],
    },
  ],
};

describe("a name or folder that is not text (#5378)", () => {
  test("reads as missing on a space with tabs or without and on a tab, leaving every space listed", () => {
    expect(readDocument(REAL).kind).toBe("ok");
    const doc = ok(REAL);
    expect(docSpaces(doc)).toEqual([
      { id: "spce1369084a", name: "", folder: "/home/me", tabs: [] },
      { id: "sp-good-1", name: "Lanes", folder: "", tabs: ["g1"] },
      { id: "sp-good-2", name: "Standing", folder: "", tabs: ["g2"] },
      { id: "sp-good-3", name: "To Close", folder: "", tabs: ["g3"] },
      { id: "sp-bad-empty", name: "", folder: "", tabs: [] },
      { id: "sp-bad-full", name: "", folder: "", tabs: ["bt"] },
    ]);
    expect(tabsOf(doc).map((each) => [each.id, each.name])).toEqual([
      ["g1", ""],
      ["g2", ""],
      ["g3", ""],
      ["bt", ""],
    ]);
  });

  test("an edit that does not rename keeps the stored value, and a rename replaces it with text", () => {
    const doc = ok(REAL);
    const added = addTab(doc, { id: "sp-bad-full", folder: "" }, tab("t2"));
    expect(at(added, "spaces", 5, "name")).toEqual(BAD_NAME);
    expect(at(added, "spaces", 5, "folder")).toBe(42);
    const renamed = renameSpace(doc, "sp-bad-full", "Fixed");
    expect(at(renamed ?? {}, "spaces", 5, "name")).toBe("Fixed");
    expect(at(renamed ?? {}, "spaces", 5, "folder")).toBe(42);
    // The bad name read as "": a rename to that same empty text writes nothing.
    expect(renameSpace(doc, "sp-bad-empty", "")).toBeNull();
    const tabRenamed = renameTab(doc, "bt", "build");
    expect(tabsOf(tabRenamed ?? {})[3]?.name).toBe("build");
  });

  test("an id that is not text, tabs that are not a list, a bad tab or a bad tree stay unreadable", () => {
    expect(readDocument({ spaces: [{ folder: "", id: 7, name: "", tabs: [] }] })).toEqual({
      kind: "unreadable",
      reason: "a space field is not text",
    });
    expect(readDocument({ spaces: [{ folder: "", id: "s", name: "", tabs: {} }] })).toEqual({
      kind: "unreadable",
      reason: "a space's tabs is not a list",
    });
    expect(readDocument({ spaces: [{ folder: "", id: "s", name: "", tabs: [{ id: 7, name: "" }] }] })).toEqual({
      kind: "unreadable",
      reason: "a tab field is not text",
    });
    expect(
      readDocument({
        spaces: [
          {
            folder: "",
            id: "s",
            name: "",
            tabs: [{ id: "t", name: "", root: { id: "t", type: "grid", children: [] } }],
          },
        ],
      }),
    ).toEqual({ kind: "unreadable", reason: 'a layout node of type "grid"' });
  });
});

const spacesOfEdit = (edited: JsonObject | null): readonly JsonValue[] => {
  const spaces = edited?.["spaces"];
  if (!Array.isArray(spaces)) throw new Error("no spaces");
  return spaces;
};

describe("entries an edit cannot show survive it untouched (#5378)", () => {
  const notSpace: JsonValue = "a space that is not an object";
  const notTab: JsonValue = "a tab that is not an object";
  const badTree: JsonObject = {
    id: "tb-bad",
    name: "",
    root: { id: "tb-bad", type: "grid", children: [] },
  };
  const notList: JsonObject = { folder: "", id: "sp-broken", name: "broken", tabs: "nope" };
  const doc: JsonObject = {
    note: "kept",
    spaces: [
      {
        folder: "",
        id: "sp-a",
        name: "alpha",
        tabs: [{ ...tab("a1"), name: "" }, notTab, badTree],
      },
      notSpace,
      notList,
      { folder: "", id: "sp-b", name: "beta", tabs: [tab("b1")] },
    ],
  };

  test("a tab opened beside a pinned one lands right after it in the shown order, never after the unpinned ones (#1561)", () => {
    const pinned: JsonObject = {
      spaces: [{ folder: "", id: "sa", name: "alpha", tabs: [tab("t0"), tab("t1")] }],
    };
    const added = addTab(pinned, { id: "sa", folder: "" }, tab("NEW"), "t1", new Set(["t1"]));
    expect(tabsOf(added ?? {}, new Set(["t1"])).map((each) => each.id)).toEqual(["t1", "NEW", "t0"]);
    const other: JsonObject = {
      spaces: [
        { folder: "", id: "sa", name: "a", tabs: [tab("x0"), tab("x1")] },
        { folder: "", id: "sb", name: "b", tabs: [tab("t0"), tab("t1")] },
      ],
    };
    const moved = moveTabToSpace(other, "x1", "sb", new Set(["t1", "x1"]));
    expect(tabsOf(moved ?? {}, new Set(["t1", "x1"])).map((each) => each.id)).toEqual(["x0", "t1", "x1", "t0"]);
    expect(docSpaces(moved ?? {})[1]?.tabs).toEqual(["t1", "x1", "t0"]);
  });

  test("moving a tab leaves every other tab whose id matches or is missing (#5378 review)", () => {
    const idlessTabs: readonly JsonObject[] = [{ name: "one" }, { name: "two" }];
    const idless: JsonObject = {
      spaces: [
        { folder: "", id: "sa", name: "a", tabs: [...idlessTabs] },
        { folder: "", id: "sb", name: "b", tabs: [] },
      ],
    };
    const moved = moveTabToSpace(idless, "", "sb", new Set(), {
      tab: { at: 0, of: 2, entry: idlessTabs[0] ?? {} },
    });
    expect(tabsOf(moved ?? {}).filter((each) => each.space === "sa")).toHaveLength(1);
    expect(tabsOf(moved ?? {}).filter((each) => each.space === "sb")).toHaveLength(1);
    const twinA: JsonObject = { ...tab("dup"), name: "one" };
    const twinB: JsonObject = { ...tab("dup"), name: "two" };
    const twins: JsonObject = {
      spaces: [
        { folder: "", id: "sa", name: "a", tabs: [twinA, twinB] },
        { folder: "", id: "sb", name: "b", tabs: [] },
      ],
    };
    const told = moveTabToSpace(twins, "dup", "sb", new Set(), {
      tab: { at: 0, of: 2, entry: twinA },
    });
    expect(
      tabsOf(told ?? {})
        .filter((each) => each.space === "sa")
        .map((each) => each.name),
    ).toEqual(["two"]);
    expect(
      tabsOf(told ?? {})
        .filter((each) => each.space === "sb")
        .map((each) => each.name),
    ).toEqual(["one"]);
  });

  test("the document's unknown entries survive every edit untouched (#5378)", () => {
    const spaces = spacesOfEdit(renameTab(doc, "a1", "renamed"));
    expect(spaces[1]).toBe(notSpace);
    expect(spaces[2]).toBe(notList);
    const tabs = isJsonObject(spaces[0]) ? spaces[0]["tabs"] : undefined;
    expect(Array.isArray(tabs) ? tabs[1] : null).toBe(notTab);
    expect(JSON.stringify(Array.isArray(tabs) ? tabs[2] : null)).toBe(JSON.stringify(badTree));
    expect(spacesOfEdit(renameSpace(doc, "sp-b", "beta renamed"))[1]).toBe(notSpace);
  });

  test("adding, moving, removing and space edits keep them too, and never overwrite a non-list tabs", () => {
    const added = spacesOfEdit(addTab(doc, { id: "sp-a", folder: "" }, tab("a2")));
    expect(added[1]).toBe(notSpace);
    expect(JSON.stringify(added[0])).toContain(JSON.stringify(notTab));
    expect(JSON.stringify(added[0])).toContain(JSON.stringify(badTree));
    expect(JSON.stringify(spacesOfEdit(moveTab(doc, "a1", 1))[0])).toContain(JSON.stringify(notTab));
    expect(addTab(doc, { id: "sp-broken", folder: "" }, tab("x"))).toBeNull();
    expect(JSON.stringify(spacesOfEdit(removeTab(doc, "a1"))[0])).toContain(JSON.stringify(notTab));
    expect(spacesOfEdit(removeSpace(doc, "sp-a"))[0]).toBe(notSpace);
    const moved = spacesOfEdit(moveSpace(doc, "sp-b", 0));
    expect(moved).toHaveLength(4);
    expect(moved[1]).toBe(notSpace);
    expect(moved.some((each) => each === notList)).toBe(true);
  });
});

/** The tabs stored in a space, as written, for the pick tests below. */
const rawTabsAt = (doc: JsonObject | null, spaceAt = 0): readonly JsonValue[] => {
  const space = rawSpaces(doc)[spaceAt];
  return isJsonObject(space) && Array.isArray(space["tabs"]) ? space["tabs"] : [];
};
const rawTab = (id: string, name: string, row: string): JsonObject => ({
  ...(id === "" ? {} : { id }),
  name,
  root: { children: [], id: row, type: "row" },
});
const spot = (entry: JsonValue, index: number, of: number) => ({
  at: index,
  of,
  entry: entry as JsonObject,
});
const withTabs = (tabs: readonly JsonObject[]): JsonObject => ({
  spaces: [{ folder: "", id: "sa", name: "a", tabs }],
});
const remote = (tabs: readonly JsonObject[]): JsonObject => structuredClone(withTabs(tabs));
const remoteSpaces = (spaces: readonly JsonObject[]): JsonObject => structuredClone({ spaces });

describe("closing or editing one entry among those sharing an id (#5388)", () => {
  const one = rawTab("", "one", "r1");
  const two = rawTab("", "two", "r2");
  const noIds: JsonObject = { spaces: [{ folder: "", id: "sa", name: "a", tabs: [one, two] }] };

  test("two tabs without ids: closing either leaves the other, and with nothing saying which none closes", () => {
    const first = removeTab(noIds, "", spot(one, 0, 2));
    expect(rawTabsAt(first)).toEqual([two]);
    expect(rawTabsAt(first)[0]).toBe(two);
    const second = removeTab(noIds, "", spot(two, 1, 2));
    expect(rawTabsAt(second)).toEqual([one]);
    expect(removeTab(noIds, "")).toBeNull();
  });

  test("two tabs with the same id: closing each keeps the other; rename, edit, move and move-to-space act on the picked one", () => {
    const a = rawTab("dup", "one", "r1");
    const b = rawTab("dup", "two", "r2");
    const other = rawTab("other", "other", "r3");
    const doc: JsonObject = {
      spaces: [
        { folder: "", id: "sa", name: "a", tabs: [a, b, other] },
        { folder: "", id: "sb", name: "b", tabs: [] },
      ],
    };
    const spotB = spot(b, 1, 2);
    expect(rawTabsAt(removeTab(doc, "dup", spotB))[0]).toBe(a);
    expect(rawTabsAt(removeTab(doc, "dup", spot(a, 0, 2)))[0]).toBe(b);
    expect(removeTab(doc, "dup")).toBeNull();
    expect(tabsOf(renameTab(doc, "dup", "renamed", spotB) ?? {}).map((each) => each.name)).toEqual([
      "one",
      "renamed",
      "other",
    ]);
    expect(renameTab(doc, "dup", "renamed")).toBeNull();
    const edited = editTab(doc, "dup", (root) => ({ ...root, id: "moved-root" }), spotB);
    expect(tabsOf(edited ?? {}).map((each) => each.root["id"])).toEqual(["r1", "moved-root", "r3"]);
    expect(editTab(doc, "dup", (root) => root)).toBeNull();
    const moved = moveTab(doc, "dup", 0, new Set(), spotB);
    expect(tabsOf(moved ?? {}).map((each) => each.name)).toEqual(["two", "one", "other"]);
    expect(moveTab(doc, "dup", 0)).toBeNull();
    const there = moveTabToSpace(doc, "dup", "sb", new Set(), { tab: spotB });
    expect(rawTabsAt(there)[0]).toBe(a);
    expect(rawTabsAt(there, 1)).toEqual([b]);
    expect(moveTabToSpace(doc, "dup", "sb")).toBeNull();
  });

  test("two spaces with the same id or none: closing, renaming or moving each acts on the picked one only", () => {
    const a = rawTab("a1", "one", "r1");
    const b = rawTab("b1", "two", "r2");
    const s1: JsonObject = { folder: "", id: "dup", name: "one", tabs: [a] };
    const s2: JsonObject = { folder: "", id: "dup", name: "two", tabs: [b] };
    const doc: JsonObject = { spaces: [s1, s2] };
    expect(rawSpaces(removeSpace(doc, "dup", spot(s2, 1, 2)))).toEqual([s1]);
    expect(rawSpaces(removeSpace(doc, "dup", spot(s2, 1, 2)))[0]).toBe(s1);
    expect(rawSpaces(removeSpace(doc, "dup", spot(s1, 0, 2)))[0]).toBe(s2);
    expect(removeSpace(doc, "dup")).toBeNull();
    const renamed = renameSpace(doc, "dup", "renamed", spot(s2, 1, 2));
    expect(docSpaces(renamed ?? {}).map((each) => each.name)).toEqual(["one", "renamed"]);
    expect(renameSpace(doc, "dup", "renamed")).toBeNull();
    expect(rawSpaces(moveSpace(doc, "dup", 0, spot(s2, 1, 2)))[0]).toBe(s2);
    expect(moveSpace(doc, "dup", 0)).toBeNull();
    const n1: JsonObject = { folder: "", name: "one", tabs: [] };
    const n2: JsonObject = { folder: "", name: "two", tabs: [] };
    const noSpaceIds: JsonObject = { spaces: [n1, n2] };
    expect(rawSpaces(removeSpace(noSpaceIds, "", spot(n2, 1, 2)))).toEqual([n1]);
    expect(removeSpace(noSpaceIds, "")).toBeNull();
  });

  test("a close set removes every picked tab, or none when one of them changed (#5388)", () => {
    const a = rawTab("dup", "one", "r1");
    const b = rawTab("dup", "two", "r2");
    const c = rawTab("dup", "three", "r3");
    const other = rawTab("o", "other", "r4");
    const doc: JsonObject = { spaces: [{ folder: "", id: "sa", name: "a", tabs: [a, b, other] }] };
    const picks = [
      { id: "dup", spot: spot(b, 1, 2) },
      { id: "o", spot: spot(other, 0, 1) },
    ];
    const closed = removeTabs(doc, picks);
    expect(rawTabsAt(closed).map((each) => (isJsonObject(each) ? each["name"] : null))).toEqual(["one"]);
    const changed: JsonObject = {
      spaces: [{ folder: "", id: "sa", name: "a", tabs: [a, c, other] }],
    };
    expect(removeTabs(changed, picks)).toBeNull();
  });

  test("another device's change in between: nothing closes when the picked entry cannot be told apart", () => {
    const a = rawTab("dup", "one", "r1");
    const b = rawTab("dup", "two", "r2");
    const c = rawTab("dup", "three", "r3");
    const other = rawTab("other", "other", "r4");
    // Another device's write, read back from the core: the entries are new objects.
    const spotB = spot(b, 1, 2);
    // Another device removed one sharing the id, added one, reordered them or replaced the picked one.
    expect(removeTab(remote([b]), "dup", spotB)).toBeNull();
    expect(removeTab(remote([a]), "dup", spotB)).toBeNull();
    expect(removeTab(remote([a, b, c]), "dup", spotB)).toBeNull();
    expect(removeTab(remote([b, a]), "dup", spotB)).toBeNull();
    expect(removeTab(remote([a, c]), "dup", spotB)).toBeNull();
    // Another device changed something unrelated: the picked tab is still told apart and closes.
    const unrelated = removeTab(remote([a, b, other]), "dup", spotB);
    expect(rawTabsAt(unrelated).map((each) => (isJsonObject(each) ? each["name"] : null))).toEqual(["one", "other"]);
    const s1: JsonObject = { folder: "", id: "dup", name: "one", tabs: [] };
    const s2: JsonObject = { folder: "", id: "dup", name: "two", tabs: [] };
    const s3: JsonObject = { folder: "", id: "dup", name: "three", tabs: [] };
    expect(removeSpace(remoteSpaces([s1]), "dup", spot(s2, 1, 2))).toBeNull();
    expect(removeSpace(remoteSpaces([s1, s2, s3]), "dup", spot(s2, 1, 2))).toBeNull();
    expect(removeSpace(remoteSpaces([s2, s1]), "dup", spot(s2, 1, 2))).toBeNull();
    expect(
      rawSpaces(removeSpace(remoteSpaces([s1, s2, s3]), "dup", spot(s3, 2, 3))).map((each) =>
        isJsonObject(each) ? each["name"] : null,
      ),
    ).toEqual(["one", "two"]);
  });
});
