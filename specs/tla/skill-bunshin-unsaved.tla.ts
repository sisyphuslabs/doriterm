// save(), forget() and answer() in skills/doriterm/scripts/endpoint/ledger.ts: one op whose outcome the store may not take, because
// the disk fills and frees at any time, while a caller asks for it. The
// row of an op that was refused an exec slot is dropped where another's is saved; the rules are the same. Left out: a worker that dies with an unsaved
// outcome, which the next one settles as indeterminate.
let disk: "free" | "full" = "free";
let op: "running" | "ended" = "running";
let row: "running" | "done" = "running";
let unsaved = false;
let events = 0;
let heardInFlightAfterEnd = false;

export function fills() {
  disk = "full";
}

export function frees() {
  disk = "free";
}

const save = () => {
  if (disk === "full") {
    unsaved = true;
    return;
  }
  row = "done";
  unsaved = false;
  events++;
};

export function ends() {
  if (op === "ended") return;
  op = "ended";
  save();
}

export function savesAgain() {
  if (unsaved) save();
}

export function asks() {
  if (op === "ended" && row === "running" && !unsaved) heardInFlightAfterEnd = true;
}

export const anEndedOpIsAnswered = () => !heardInFlightAfterEnd;
export const oneEventOnceSaved = () => events === (row === "done" ? 1 : 0);
