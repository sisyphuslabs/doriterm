// handle() in skills/doriterm/scripts/vendor/surface/mcp.ts under serveStdio() in stdio.ts: one connection, two calls.
// A call: running (its operation works), cleaning (its reply passes the redactor), writing (handle resolved, the line
// is not written yet). An operation may ignore its signal and end by itself, so ending needs no abort.
// Left out: a request id used twice at once, and HTTP, where a request is alone on its connection.
type Id = "a" | "b";
type Phase = "idle" | "running" | "cleaning" | "writing" | "replied" | "dropped";

let phase: { a: Phase; b: Phase } = { a: "idle", b: "idle" };
let tracked = { a: false, b: false };
let asked = { a: false, b: false };
let aborted = { a: false, b: false };
let inputOpen = true;
let exited = false;

export function request(id: Id) {
  if (!inputOpen || phase[id] !== "idle") return;
  phase[id] = "running";
  tracked[id] = true;
}

// notifications/cancelled: a call that is no longer tracked has its reply on the way, and keeps it.
export function cancel(id: Id) {
  if (!inputOpen || !tracked[id]) return;
  asked[id] = true;
  aborted[id] = true;
}

export function operationEnds(id: Id) {
  if (phase[id] !== "running") return;
  phase[id] = "cleaning";
}

// The return and the finally of handle(): the signal is read and the call is forgotten in one step.
export function replyIsClean(id: Id) {
  if (phase[id] !== "cleaning") return;
  phase[id] = aborted[id] ? "dropped" : "writing";
  tracked[id] = false;
}

export function write(id: Id) {
  if (phase[id] !== "writing") return;
  phase[id] = "replied";
}

export function closeInput() {
  inputOpen = false;
}

const ended = (id: Id) => phase[id] === "idle" || phase[id] === "replied" || phase[id] === "dropped";

// serveStdio() waits for every answer in flight.
export function exit() {
  if (inputOpen || !ended("a") || !ended("b")) return;
  exited = true;
}

export const noReplyAfterACancel = () => !(aborted.a && phase.a === "replied") && !(aborted.b && phase.b === "replied");
export const onlyACancelDropsAReply = () => (phase.a !== "dropped" || asked.a) && (phase.b !== "dropped" || asked.b);
export const theServerEndsAfterItsAnswers = () => !exited || (ended("a") && ended("b"));
export const nothingFinishedStaysTracked = () => !(tracked.a && ended("a")) && !(tracked.b && ended("b"));
