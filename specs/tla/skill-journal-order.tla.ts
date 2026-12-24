// Two sessions rename one tab: commit in skills/doriterm/scripts/src/commit.ts writes the document, then
// inWriteOrder in src/journal.ts places the entry. Both share one journal file, whose lock makes each record one step.
// Left out: an undo that starts while a session has written and not yet recorded, and a document that starts over.
type Session = 1 | 2;

let name: 0 | Session = 0;
let version = 0;
let phase = { 1: "start", 2: "start" };
let wrote = { 1: 0, 2: 0 };
let before = { 1: 0, 2: 0 };
let journal = "";
let undone = 0;

export function write(id: Session) {
  if (phase[id] !== "start") return;
  before[id] = name;
  name = id;
  version++;
  wrote[id] = version;
  phase[id] = "written";
}

export function record(id: Session) {
  if (phase[id] !== "written") return;
  phase[id] = "recorded";
  if (journal === "") {
    journal = id === 1 ? "1" : "2";
    return;
  }
  const other: Session = id === 1 ? 2 : 1;
  const mine = id === 1 ? "1" : "2";
  journal = wrote[other] > wrote[id] ? mine + journal : journal + mine;
}

export function undo() {
  if (phase[1] !== "recorded" || phase[2] !== "recorded" || journal === "") return;
  const top: Session = journal.endsWith("1") ? 1 : 2;
  // A rename that is not what the tab shows now is a conflict: skipped, and the entry is passed over.
  if (name === top) name = before[top] === 0 ? 0 : before[top] === 1 ? 1 : 2;
  journal = journal.slice(0, -1);
  undone++;
}

export const everythingUndoneIsTheStart = () => undone < 2 || name === 0;
export const theNewestGoesFirst = () => undone !== 1 || name !== (wrote[1] > wrote[2] ? 1 : 2);
