// term.kill() and term.close() in skills/doriterm/scripts/src/terminal-handle.ts: two callers end one terminal,
// whose program may also exit by itself. hc drops the row of a removeOnExit terminal at its end, a kill included.
// Left out: term.remove(), a person's terminal, and a link that drops.

// unlessGone: hc's not_found for a terminal this call has read counts as done.
const goneIsDone = true;

type Who = "a" | "b";
type Pc = "start" | "kill" | "remove" | "resolved" | "rejected";

let removeOnExit = false;
let row: "live" | "finished" | "gone" = "live";
let pc: Record<Who, Pc> = { a: "start", b: "start" };
let closes = { a: false, b: false };

const end = () => {
  if (row === "live") row = removeOnExit ? "gone" : "finished";
};

export function startedToBeRemoved() {
  if (row !== "live" || pc.a !== "start" || pc.b !== "start") return;
  removeOnExit = true;
}

export function programExits() {
  end();
}

// ownedOrRefuse: a terminal that is not there is refused before anything is sent.
export function read(id: Who, close: boolean) {
  if (pc[id] !== "start" || row === "gone") return;
  closes[id] = close;
  pc[id] = close && row === "finished" ? "remove" : "kill";
}

// terminal.kill: hc answers not_found when the row is gone by the time it replies.
export function kill(id: Who) {
  if (pc[id] !== "kill") return;
  end();
  if (row === "gone" && !goneIsDone) pc[id] = "rejected";
  else pc[id] = closes[id] ? "remove" : "resolved";
}

// terminal.rm
export function remove(id: Who) {
  if (pc[id] !== "remove") return;
  if (row === "gone" && !goneIsDone) pc[id] = "rejected";
  else pc[id] = "resolved";
  row = "gone";
}

const resolved = (id: Who) => pc[id] === "resolved";

export const anEndedTerminalIsNoFailure = () => pc.a !== "rejected" && pc.b !== "rejected";
export const resolvedMeansEnded = () => (!resolved("a") && !resolved("b")) || row !== "live";
export const closedMeansGone = () => ((!resolved("a") || !closes.a) && (!resolved("b") || !closes.b)) || row === "gone";
