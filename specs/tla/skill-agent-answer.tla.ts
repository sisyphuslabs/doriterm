// dt.agents.answer() on a blocked terminal, in skills/doriterm/scripts/src/agents-answer.ts: read that it still asks
// the listed question, type with force, read back. The program, or a person at its screen, moves on at any time.
// Two limits are hc's and stay visible here: a move between the check and the send is not refused, so the words reach
// the next question; and the same words asked again with nothing reported between read as one question (not_closed).
type Words = "go" | "stop";

let question = 1;
let words: Words = "go";
let since = 1;
let open = true;
let answering: "no" | "listed" | "checked" | "typed" | "closed" | "not_closed" | "not_open" | "refused" = "no";
let listed: Words = "go";
let checked = { question: 0, since: 0 };
let otherWordsAccepted = false;
let closedWhileOpen = false;
let changeHidden = false;

export function programMovesOn(reportsWork: boolean, next: Words | "none") {
  if (!open || question >= 4) return;
  question++;
  if (reportsWork || next === "none") since++;
  if (next === "none") open = false;
  else words = next;
}

export function list() {
  if (answering !== "no" || !open) return;
  listed = words;
  answering = "listed";
}

export function check() {
  if (answering !== "listed") return;
  if (!(open && words === listed)) {
    answering = "not_open";
    return;
  }
  checked = { question, since };
  otherWordsAccepted = words !== listed;
  answering = "checked";
}

// hc refuses a blocked program unless the send is forced.
const force = true;

export function send() {
  if (answering !== "checked") return;
  answering = force || !open ? "typed" : "refused";
}

export function readBack(last: boolean) {
  if (answering !== "typed") return;
  const stillAsks = open && words === listed && since === checked.since;
  if (!stillAsks) {
    answering = "closed";
    closedWhileOpen = open && question === checked.question;
  } else if (last) {
    answering = "not_closed";
    changeHidden = !open || words !== listed || since !== checked.since;
  }
}

export const aBlockedProgramTakesTheAnswer = () => answering !== "refused";
export const onlyTheListedWordsAreAccepted = () => !otherWordsAccepted;
export const closedIsNeverWrong = () => !closedWhileOpen;
export const notClosedHidesNoChange = () => !changeHidden;
