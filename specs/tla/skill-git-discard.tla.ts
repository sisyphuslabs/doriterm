// DISCARD in skills/doriterm/scripts/src/machine-git-write.ts: two worktrees of one repository drop a changed file at
// once, and a person may edit either file between any two steps. A file holds HEAD's text, the change or a later edit.
// Left out: what was staged (kept in the saved commit's second parent) and git itself failing.
type Tree = "one" | "two";

let file = { one: "change", two: "change" };
let edited = { one: false, two: false };
let ref = { one: "", two: "" };
let step = { one: "start", two: "start" };

// commit-tree and update-ref: what the file holds now, under a ref only this call writes.
export function save(tree: Tree) {
  if (step[tree] !== "start") return;
  ref[tree] = file[tree];
  step[tree] = "saved";
}

export function personEdits(tree: Tree) {
  if (edited[tree]) return;
  edited[tree] = true;
  file[tree] = "edit";
}

// read-tree -m -u: back to HEAD, or refused with the file untouched when it no longer holds what was saved.
export function takeBack(tree: Tree) {
  if (step[tree] !== "saved") return;
  if (file[tree] !== ref[tree]) {
    step[tree] = "refused";
    return;
  }
  file[tree] = "head";
  step[tree] = "done";
}

const kept = (tree: Tree) =>
  file[tree] === (edited[tree] ? "edit" : "change") || ref[tree] === (edited[tree] ? "edit" : "change");
export const nothingIsLost = () =>
  (kept("one") || (edited.one && file.one === "edit")) && (kept("two") || (edited.two && file.two === "edit"));
export const doneMeansSaved = () => (step.one !== "done" || ref.one !== "") && (step.two !== "done" || ref.two !== "");
