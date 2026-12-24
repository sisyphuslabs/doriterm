// Client A placed version 1 and stays; client B brings version 2, whose worker prunes trees nobody used for a week.
// A's steps are send() in endpoint-transport.ts and call() in endpoint/main.ts; the prune is pruneTrees() in
// endpoint/tree-update.ts. The prune may land between any two steps of a call.
let there = true;
let weekUnused = false;
let placed = true;
let call: "none" | "starting" | "running" | "answered" = "none";
let prunedWhileRunning = false;
let calls = 0;
let missed = 0;

export function aWeekPasses() {
  if (call !== "starting" && call !== "running") weekUnused = true;
}
export function newerWorkerPrunes() {
  if (!there || !weekUnused) return;
  there = false;
  if (call === "running") prunedWhileRunning = true;
}

export function clientCalls() {
  if (call === "starting" || call === "running" || calls >= 3) return;
  calls++;
  call = "starting";
  missed = 0;
}
// placement(): kept per client, installed again only once it was dropped.
export function install() {
  if (call !== "starting" || placed) return;
  placed = true;
  there = true;
  weekUnused = false;
}
// bun loads main.ts, which marks its tree as used; without the file, the client drops the placement and asks again.
export function start() {
  if (call !== "starting" || !placed) return;
  if (there) {
    weekUnused = false;
    call = "running";
  } else {
    placed = false;
    if (missed < 2) missed++;
  }
}
export function answer() {
  if (call === "running") call = "answered";
}

export const aCallMeetsAPrunedTreeOnce = () => missed <= 1;
export const aTreeInUseIsKept = () => !prunedWhileRunning;
