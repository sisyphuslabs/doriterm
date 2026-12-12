import { TREE_LIMIT } from "@doriface/protocol";
import { expect, test } from "bun:test";
import { emptyTree, followExpanded, toggled, treeRows, withFolder } from "./file-tree.ts";

const read = (names: readonly string[], dirs: readonly string[] = [], limited = false) => ({
  phase: "read" as const,
  entries: [
    ...dirs.map((name) => ({ kind: "dir" as const, name })),
    ...names.map((name) => ({ kind: "file" as const, name })),
  ],
  limited,
});

const shape = (state: ReturnType<typeof emptyTree>) =>
  treeRows(state).rows.map(
    (row) =>
      `${"  ".repeat(row.depth)}${row.kind === "entry" ? row.entry.name : row.kind === "status" ? row.read.phase : "more"}`,
  );

test("the root reads first, then shows its entries; an opened folder reads, then nests its entries", () => {
  let tree = emptyTree();
  expect(shape(tree)).toEqual(["reading"]);
  tree = withFolder(tree, "", read(["README.md"], ["src"]));
  expect(shape(tree)).toEqual(["src", "README.md"]);
  tree = toggled(tree, "src");
  expect(shape(tree)).toEqual(["src", "  reading", "README.md"]);
  tree = withFolder(tree, "src", read(["deploy.ts"]));
  expect(shape(tree)).toEqual(["src", "  deploy.ts", "README.md"]);
});

test("closing a folder hides its entries and opening it again shows them without a new read", () => {
  let tree = toggled(withFolder(withFolder(emptyTree(), "", read([], ["src"])), "src", read(["a.ts"])), "src");
  expect(shape(tree)).toEqual(["src", "  a.ts"]);
  tree = toggled(tree, "src");
  expect(shape(tree)).toEqual(["src"]);
  expect(shape(toggled(tree, "src"))).toEqual(["src", "  a.ts"]);
});

test("a failed folder keeps its row in place, so an unreadable folder never reads as empty", () => {
  const tree = withFolder(toggled(withFolder(emptyTree(), "", read([], ["secret"])), "secret"), "secret", {
    phase: "failed",
    reason: "permission denied",
  });
  expect(shape(tree)).toEqual(["secret", "  failed"]);
});

test("a cut folder ends with a notice, and the tree stops at TREE_LIMIT entries", () => {
  expect(shape(withFolder(emptyTree(), "", read(["a"], [], true)))).toEqual(["a", "more"]);
  const many = Array.from({ length: TREE_LIMIT + 3 }, (_, i) => `f${i}`);
  const all = treeRows(withFolder(emptyTree(), "", read(many)));
  expect(all.rows).toHaveLength(TREE_LIMIT);
  expect(all.limited).toBe(true);
});

test("git's own folder is not shown", () => {
  expect(shape(withFolder(emptyTree(), "", read(["a.ts"], [".git", "src"])))).toEqual(["src", "a.ts"]);
});

test("a folder another device or an agent expands opens and is read; one it collapses closes", () => {
  const tree = withFolder(emptyTree(), "", read(["README.md"], ["src", "docs"]));
  const opened = followExpanded(tree, [], ["src"]);
  expect(opened?.unread).toEqual(["src"]);
  expect(shape(opened?.state ?? tree)).toEqual(["src", "  reading", "docs", "README.md"]);
  const closed = followExpanded(withFolder(opened?.state ?? tree, "src", read(["a.ts"])), ["src"], []);
  expect(closed?.unread).toEqual([]);
  expect(shape(closed?.state ?? tree)).toEqual(["src", "docs", "README.md"]);
});

test("the person's own toggle coming back through the document changes nothing", () => {
  const tree = toggled(withFolder(emptyTree(), "", read([], ["src"])), "src");
  expect(followExpanded(tree, [], ["src"])).toBeNull();
  expect(followExpanded(toggled(tree, "src"), ["src"], [])).toBeNull();
});

test("a filter shows only matching entries and the folders above them, opened, searching what has been read", () => {
  let tree = withFolder(emptyTree(), "", read(["README.md", "deploy.md"], ["src", "docs"]));
  tree = withFolder(tree, "src", read(["deploy.ts", "main.ts"], ["lib"]));
  tree = withFolder(tree, "src/lib", read(["Deploy-util.ts"]));
  expect(shape({ ...tree, open: new Set([""]) })).toEqual(["src", "docs", "README.md", "deploy.md"]);
  const filtered = treeRows({ ...tree, open: new Set([""]) }, " deploy ").rows.map((row) =>
    row.kind === "entry" ? `${"  ".repeat(row.depth)}${row.entry.name}` : row.kind,
  );
  expect(filtered).toEqual(["src", "  lib", "    Deploy-util.ts", "  deploy.ts", "deploy.md"]);
  expect(treeRows(tree, "zzz").rows).toEqual([]);
  expect(treeRows(tree, "  ").rows.length).toBe(treeRows(tree).rows.length);
});
