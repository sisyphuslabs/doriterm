// files.readBytes in skills/doriterm/scripts/src/machine-files.ts: a file read in one range or two, each by a call of its own,
// while another program may replace it with one of the same size, twice at most. Left out: a change of size, which the
// byte count catches, and a file system whose change time does not move when a file is written.
let version = 0;
let before = 0;
let first = 0;
let second = 0;
let step: "look" | "first" | "second" | "check" | "returned" | "refused" = "look";

export function replaced() {
  if (version === 2) return;
  version++;
}

export function look() {
  if (step !== "look") return;
  before = version;
  step = "first";
}

export function readFirst() {
  if (step !== "first") return;
  first = version;
  step = "second";
}

// The whole file came in one range.
export function readAll() {
  if (step !== "first") return;
  first = version;
  second = version;
  step = "check";
}

export function readSecond() {
  if (step !== "second") return;
  second = version;
  step = "check";
}

// The stamp taken right after the last range, in the same call.
export function lookAgain() {
  if (step !== "check") return;
  step = version === before ? "returned" : "refused";
}

export const whatIsReturnedIsTheFileLookedAt = () => step !== "returned" || (first === before && second === before);
export const refusedOnlyWhenItChanged = () => step !== "refused" || version > 0;
