// term.send(text, { expect: { pid, conversation } }) in skills/doriterm/scripts/src/terminal-handle.ts: the sender chose
// conversation "a"; the agent may switch, inside one process or by a relaunch, before, between and after the check
// (checkConversation, conversation.ts) and the typing (terminal.send), which hc cannot do as one step.
// omo takes its record away before the new conversation takes input. claude switches, then rewrites its record, about
// 11 ms after the key press in a trace of the real program.
// `missed` is what stays open: a switch after the check and before the text, which hc may hold up to its draft_wait,
// and one the record does not show yet. Left out: claude's agents view, which is a record nobody can read here.
type Conversation = "a" | "b";

let talking: Conversation = "a";
let record: "a" | "b" | "none" = "a";
let switching: "no" | "record gone" | "record behind" = "no";
let pid: 1 | 2 = 1;
let pc: "chosen" | "checked" | "typed" | "refused" = "chosen";
let typedInto: "nowhere" | "a" | "b" = "nowhere";
let missed = false;
let disturbed = false;

const otherOf = (id: Conversation): Conversation => (id === "a" ? "b" : "a");

export function omoTakesItsRecordAway() {
  if (switching !== "no") return;
  record = "none";
  switching = "record gone";
  disturbed = true;
}

export function omoSwitches() {
  if (switching !== "record gone") return;
  talking = otherOf(talking);
  record = talking;
  switching = "no";
  if (pc === "checked") missed = true;
}

export function claudeSwitches() {
  if (switching !== "no") return;
  talking = otherOf(talking);
  switching = "record behind";
  disturbed = true;
  if (pc === "checked") missed = true;
}

export function claudeWritesItsRecord() {
  if (switching !== "record behind") return;
  record = talking;
  switching = "no";
}

export function relaunch() {
  if (pid === 2 || switching !== "no") return;
  pid = 2;
  talking = "b";
  record = "b";
  disturbed = true;
  if (pc === "checked") missed = true;
}

export function check() {
  if (pc !== "chosen") return;
  pc = pid === 1 && record === "a" ? "checked" : "refused";
  if (switching === "record behind") missed = true;
}

export function type() {
  if (pc !== "checked") return;
  typedInto = talking;
  pc = "typed";
}

export const aSwitchTheRecordShowsIsNeverTypedInto = () => typedInto !== "b" || missed;
export const aRefusalHasACause = () => pc !== "refused" || disturbed;
export const onlyACheckedSendTypes = () => typedInto === "nowhere" || pc === "typed";
