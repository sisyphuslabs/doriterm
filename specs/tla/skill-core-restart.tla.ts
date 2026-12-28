// One call of the Doriterm SDK while the core restarts (skills/doriterm/scripts/src/hc-retry.ts, throughRestart and
// wrote; the caller of a doc.set is untilWritten in doc-write.ts, the keyed send is in terminal-handle.ts). The core
// may go down before the connection, between connect, write and reply, and up to twice. "single" is a write sent at
// most once, "set" a compare-and-set that plans again on a conflict, "keyed" a term.send with a key: its claim label,
// written by one caller, is repeatable, and its typing is single; its caller may send again with the same key.
// Left out: reads (they change nothing), a request another machine's core still holds after this one went down, and
// a second sender with the key (skill-send-key).
type Kind = "none" | "single" | "set" | "keyed";
type Step =
  "idle" | "connects" | "sent" | "cut" | "pauses" | "looks" | "conflict" | "done" | "unknown" | "notSent" | "duplicate";
type Doc = "base" | "ours" | "other";

let kind: Kind = "none";
let step: Step = "idle";
let core: "up" | "down" = "up";
let restarts = 0;
let wire: "empty" | "request" | "accepted" | "refused" = "empty";
let lost = false; // a repeatable write went out and its reply never came
let typed = 0;
let claim = false;
let claiming = false; // the keyed send is at its label, not yet at its text
let calls = 0;
let version = 0;
let at = 0; // the version the write is made at
let doc: Doc = "base";
let applied = 0;

export function begin(as: "single" | "set" | "keyed") {
  if (step !== "idle") return;
  kind = as;
  claiming = as === "keyed";
  calls = 1;
  step = "connects";
}

export function connect() {
  if (step !== "connects") return;
  if (core === "up") {
    wire = "request";
    step = "sent";
    return;
  }
  step = kind === "single" || (kind === "keyed" && !claiming) ? "notSent" : "pauses";
}

export function coreTakes() {
  if (core !== "up" || step !== "sent" || wire !== "request") return;
  wire = "accepted";
  if (kind === "set" && version !== at) {
    wire = "refused";
    return;
  }
  if (kind === "set") {
    version++;
    doc = "ours";
    applied++;
  } else if (claiming) claim = true;
  else typed++;
}

export function replyArrives() {
  if (step !== "sent" || (wire !== "accepted" && wire !== "refused")) return;
  if (wire === "refused") step = lost ? "looks" : "conflict";
  else if (claiming) {
    claiming = false;
    lost = false;
    step = "connects";
  } else step = "done";
  wire = "empty";
}

export function goesDown() {
  if (core !== "up" || restarts === 2) return;
  core = "down";
  restarts++;
  if (step === "sent") step = "cut";
  wire = "empty";
}

export function comesBack() {
  core = "up";
}

export function replyLost() {
  if (step !== "cut") return;
  if (kind === "single" || (kind === "keyed" && !claiming)) {
    step = "unknown";
    return;
  }
  lost = true;
  step = "pauses";
}

export function sendsAgain() {
  if (step === "pauses") step = "connects";
}

export function limitPasses() {
  if (step === "pauses") step = lost ? "unknown" : "notSent";
}

// wrote(): the version right after ours can only be ours when it holds our value; later writes hide whose it was.
export function look() {
  if (step !== "looks" || core !== "up") return;
  if (version > at + 1) step = "unknown";
  else step = doc === "ours" ? "done" : "conflict";
}

export function planAgain() {
  if (step !== "conflict") return;
  at = version;
  lost = false;
  step = "connects";
}

export function anotherWrites() {
  if (core !== "up" || version > 2) return;
  version++;
  doc = "other";
}

// The caller of a keyed send that failed sends the same text with the same key.
export function sameKeyAgain() {
  if (kind !== "keyed" || calls === 2 || core !== "up" || (step !== "unknown" && step !== "notSent")) return;
  calls = 2;
  lost = false;
  claiming = true;
  step = claim ? "duplicate" : "connects";
}

export const aSingleWriteLandsAtMostOnce = () => typed <= 1;
export const aChangeIsAppliedAtMostOnce = () => applied <= 1;
export const notSentIsTrue = () => step !== "notSent" || (typed === 0 && applied === 0);
export const aConflictIsTrue = () => step !== "conflict" || applied === 0;
export const doneIsTrue = () => step !== "done" || typed + applied === 1;
