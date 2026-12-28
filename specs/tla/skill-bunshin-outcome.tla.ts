// One mutating call through endpoint-transport.ts, executor-invoke.ts and endpoint/ledger.ts, and a caller that repeats
// it while its error is retryable. The machine, its worker and the line may each fail between any two steps.
// Left out: the caller's deadline, which is a `timeout` and says the work may still be running.
let row: "none" | "running" | "done" | "cut" = "none";
let phase: "ready" | "sent" | "taken" | "answered" = "ready";
let mayHaveRun = false;
let error: "" | "unreachable" | "outcome_unknown" = "";
let retries = 0;
let runs = 0;

// send(): machine.exec carries the request to a worker, whose ledger runs one request id once.
export function send() {
  if (phase === "ready" && error === "") phase = "sent";
}
export function workerTakesIt() {
  if (phase !== "sent") return;
  phase = "taken";
  if (row !== "none") return;
  row = "running";
  runs++;
}
export function finishes() {
  if (row === "running") row = "done";
}
export function workerDies() {
  if (row === "running") row = "cut";
}
export function answers() {
  if (phase !== "taken" || row === "running") return;
  phase = "answered";
  if (row === "cut") error = "outcome_unknown";
}

// callWorker: worker_down when no worker took the request, worker_lost when one did. Both are asked again.
export function noWorker() {
  if (phase === "sent") phase = "ready";
}
export function workerLost() {
  if (phase !== "taken") return;
  phase = "ready";
  mayHaveRun = true;
}

// neverStarted() is false for a line lost during the call: the worker may have it.
export function lineLost() {
  if (error !== "" || (phase !== "sent" && phase !== "taken")) return;
  phase = "ready";
  error = "outcome_unknown";
}
// hc refuses, the worker does not start, or the retries run out.
export function stopsBeforeSending() {
  if (phase !== "ready" || error !== "") return;
  error = mayHaveRun ? "outcome_unknown" : "unreachable";
}

export function callerRepeats() {
  if (error !== "unreachable" || retries >= 2) return;
  retries++;
  row = "none";
  phase = "ready";
  mayHaveRun = false;
  error = "";
}

export const retryableMeansNothingRan = () => error !== "unreachable" || runs === 0;
export const theCommandRunsOnce = () => runs <= 1;
