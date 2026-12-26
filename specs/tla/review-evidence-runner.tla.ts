// scripts/ci/review-evidence.mjs checks a manifest's TLA-ts models in one child, one after another, and replaces
// the child when a model hangs past its time limit, crashes it or has it write an unreadable line (runTlaChild and
// runTlaModels). The child's lines, its exit, the close of its output and the two timers reach the runner in any
// order. The child may hang, stay alive after its last result, or start a process that holds its output open for ever.
// Every run still ends with one outcome per model, and a time-out is reported for the model that was running.
const MODELS = 2;

type Line = "none" | "ready" | "result" | "junk";
type Timer = "none" | "model" | "reap";
type Reason = "none" | "load" | "timeout" | "junk";

// The current child and its output pipe, which holds at most one line the runner has not read yet.
let alive = true;
let holder = false;
let wroteReady = false;
let written = 0;
let unread: Line = "none";
// runTlaChild's state for the current child, which checks the models from `from` on.
let from = 0;
let loaded = false;
let got = 0;
let reason: Reason = "none";
let reaping = false;
let exitSeen = false;
let timer: Timer = "model";
let timedOut = -1;
let outcomes = 0;
let blamedWrongModel = false;

const finished = () => outcomes === MODELS;

const settle = (failed: boolean) => {
  const blamed = from + got;
  if (failed && loaded && reason === "timeout" && blamed !== timedOut) blamedWrongModel = true;
  if (!failed || !loaded || blamed + 1 >= MODELS) {
    outcomes = MODELS;
    alive = false;
    holder = false;
    unread = "none";
    timer = "none";
    return;
  }
  // runTlaModels: a fresh child checks the models behind the one that failed.
  outcomes = blamed + 1;
  from = blamed + 1;
  alive = true;
  holder = false;
  wroteReady = false;
  written = 0;
  unread = "none";
  loaded = false;
  got = 0;
  reason = "none";
  reaping = false;
  exitSeen = false;
  timer = "model";
  timedOut = -1;
};
const reap = () => {
  if (reaping) return;
  reaping = true;
  timer = "reap";
};
const stop = (why: Reason) => {
  if (reason !== "none") return;
  reason = why;
  alive = false;
  reap();
};
const arm = () => {
  if (!reaping) timer = "model";
};

export const childWritesReady = () => {
  if (!alive || wroteReady || unread !== "none") return;
  wroteReady = true;
  unread = "ready";
};
export const childWritesResult = () => {
  if (!alive || !wroteReady || written === MODELS - from || unread !== "none") return;
  written += 1;
  unread = "result";
};
export const childWritesJunk = () => {
  if (!alive || unread !== "none") return;
  unread = "junk";
};
export const childStartsHolder = () => {
  if (alive) holder = true;
};
export const holderExits = () => {
  holder = false;
};
export const childExits = () => {
  alive = false;
};

/** @fair */
export const runnerReadsLine = () => {
  if (finished() || unread === "none") return;
  const line = unread;
  unread = "none";
  if (reason !== "none") return;
  if (!loaded && line === "ready") {
    loaded = true;
    arm();
  } else if (loaded && line === "result") {
    got += 1;
    if (got === MODELS - from) settle(false);
    else arm();
  } else {
    stop("junk");
  }
};
/** @fair */
export const timerFires = () => {
  if (finished() || timer === "none") return;
  if (timer === "reap") {
    settle(true);
    return;
  }
  timer = "none";
  if (loaded) timedOut = from + got;
  stop(loaded ? "timeout" : "load");
};
/** @fair */
export const runnerSeesExit = () => {
  if (finished() || alive || exitSeen) return;
  exitSeen = true;
  reap();
};
/** @fair */
export const runnerSeesClose = () => {
  if (finished() || !exitSeen || holder || unread !== "none") return;
  settle(true);
};

export const timeOutBlamesTheRunningModel = () => !blamedWrongModel;
/** @leadsTo finished */
export const unfinished = () => !finished();
