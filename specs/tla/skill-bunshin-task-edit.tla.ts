// files.edit of a task, driven twice under one op id: task-machine.ts, endpoint/ledger.ts and files.ts editText().
// The edit can match its own result ("port" to "port_a"), so making it twice damages the file.
// Left out: a drive that ran under an older SDK, whose edit was a read and a write.
type Drive = "first" | "second";
type Row = "none" | "running" | "done" | "cut";

let row: Row = "none";
let running = 0;
let edits = 0;
let phase = { first: 0, second: 0 };
let answer = { first: "none", second: "none" };

// ledger.claim(): one transaction finds the op's row or inserts it.
export function claim(id: Drive) {
  if (phase[id] !== 0) return;
  phase[id] = 1;
  if (row !== "none") return;
  row = "running";
  running++;
}

// editText() reads the file, applies the edits and renames the new file into place; then the row settles.
export function editLands() {
  if (running === 0) return;
  running--;
  edits++;
}
export function settles() {
  if (row === "running" && running === 0) row = "done";
}
export function workerDies() {
  if (row !== "running") return;
  row = "cut";
  running = 0;
}

export function answered(id: Drive) {
  if (phase[id] !== 1 || row === "none" || row === "running") return;
  phase[id] = 2;
  answer[id] = row;
}

export const theFileIsEditedOnce = () => edits <= 1;
export const bothDrivesHearTheSame = () =>
  answer.first === "none" || answer.second === "none" || answer.first === answer.second;
export const doneMeansEdited = () => row !== "done" || edits === 1;
