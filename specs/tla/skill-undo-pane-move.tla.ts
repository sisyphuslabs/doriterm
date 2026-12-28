// Undo of one pane move across two tabs: stepsOf in skills/doriterm/scripts/src/replay.ts and applyAll in
// src/commit.ts. A person may change either tab at any point, also between undo's read and its write, where the
// document's version sends undo back to a new read. Left out: which panes the person's own edit moves.
type Tab = "a" | "b";

let inA = true;
let inB = false;
let changed = { a: false, b: false };
let phase: "start" | "moved" | "planned" | "undone" | "passed" = "start";
let version = 0;
let read = 0;
let plannedChanged = { a: false, b: false };

export function movePane() {
  if (phase !== "start") return;
  inA = false;
  inB = true;
  version++;
  phase = "moved";
}

export function personChanges(tab: Tab) {
  if (phase !== "moved" && phase !== "planned") return;
  if (changed[tab]) return;
  changed[tab] = true;
  version++;
}

export function undoReads() {
  if (phase !== "moved") return;
  read = version;
  plannedChanged = { a: changed.a, b: changed.b };
  phase = "planned";
}

export function undoWrites() {
  if (phase !== "planned") return;
  if (read !== version) {
    phase = "moved";
    return;
  }
  // One step: a conflict in either tab leaves both as they are.
  if (plannedChanged.a || plannedChanged.b) {
    phase = "passed";
    return;
  }
  inB = false;
  inA = true;
  version++;
  phase = "undone";
}

export const shownOnce = () => inA !== inB;
export const undoneMeansBack = () => phase !== "undone" || inA;
export const theirChangeIsKept = () => phase !== "undone" || (!changed.a && !changed.b);
