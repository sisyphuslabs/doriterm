// showNewShell in skills/doriterm/scripts/src/new-shell.ts, as openFolder (src/workspace-open.ts) uses it: two calls open
// one folder at once, each starting a shell for the tab it plans.
// Left out: a write that lands after the window was read back, and a person closing or adopting the tab in between.
type Id = "a" | "b";

let shownBy: "" | "a" | "b" = "";
let phase = { a: "new", b: "new" };
let shell = { a: "none", b: "none" };

// The dry run: a folder already shown starts nothing.
export function plan(id: Id) {
  if (phase[id] !== "new") return;
  phase[id] = shownBy === "" ? "planned" : "done";
}

// terminal.run
export function start(id: Id) {
  if (phase[id] !== "planned") return;
  shell[id] = "live";
  phase[id] = "started";
}

// commit(): plans on the newest window. A lost reply is a throw though the write landed; a refusal wrote nothing.
export function show(id: Id, reply: "ok" | "lost" | "refused") {
  if (phase[id] !== "started") return;
  if (reply === "refused" || shownBy !== "") {
    phase[id] = "unsure";
    return;
  }
  shownBy = id;
  phase[id] = reply === "ok" ? "done" : "unsure";
}

// endUnshown(): reads the window, then ends the shell no tab shows.
export function endUnshown(id: Id) {
  if (phase[id] !== "unsure") return;
  if (shownBy !== id) shell[id] = "ended";
  phase[id] = "done";
}

export const noHiddenShell = () =>
  (phase.a !== "done" || shell.a !== "live" || shownBy === "a") &&
  (phase.b !== "done" || shell.b !== "live" || shownBy === "b");
export const aShownShellRuns = () => shownBy === "" || shell[shownBy] === "live";
