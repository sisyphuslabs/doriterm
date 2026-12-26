// A bunshin command with a limit above hc's 600 s (viaTerminal() in skills/doriterm/scripts/src/bunshin/shell.ts): it
// runs in a terminal, and short execs before and after it make its folder, read its output and remove the folder. Any
// of them can find the core full. A caller repeats a call that is told as retryable. Left out: the wait between two
// attempts of a step, and a terminal that cannot be started.
let step: "prepare" | "run" | "read" | "settled" = "prepare";
let full = false;
let outOfPatience = false;
let ran = 0;
let answer: "none" | "result" | "retryable" | "outcome_unknown" = "none";

export function coreFills() {
  full = true;
}
export function coreFrees() {
  full = false;
}
export function prepare() {
  if (step !== "prepare") return;
  if (full) {
    step = "settled";
    answer = "retryable";
  } else step = "run";
}
export function run() {
  if (step !== "run") return;
  if (ran < 2) ran++;
  step = "read";
}
// A step after the command started is asked again while the core is full (outlast()).
export function read() {
  if (step !== "read" || full) return;
  step = "settled";
  answer = "result";
}
export function giveUp() {
  if (step !== "read" || !full) return;
  outOfPatience = true;
  step = "settled";
  answer = "outcome_unknown";
}
export function callerRepeats() {
  if (step !== "settled" || answer !== "retryable") return;
  step = "prepare";
  answer = "none";
}

export const theCommandRunsOnce = () => ran <= 1;
export const onlyAFullCoreHidesTheOutcome = () => answer !== "outcome_unknown" || outOfPatience;
