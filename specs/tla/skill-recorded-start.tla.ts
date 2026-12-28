// startRecorded in skills/doriterm/scripts/endpoint/terminal-ops-start.ts: the first look at a new recorder. Another
// core used the same terminal id before, and left a snapshot, a live recorder on the socket, or both.
// Left out: the bound on how long a recorder may take, and what follows the first look.
type By = "nobody" | "earlier" | "mine";

let socket: By = "earlier";
let snapshot: By = "earlier";
let mine: "starting" | "serving" | "ended" = "starting";
let answer: By = "nobody";

// The earlier recorder's program ends: its snapshot is written, then its socket goes.
export function earlierEnds() {
  if (socket !== "earlier") return;
  if (mine === "starting") snapshot = "earlier";
  socket = "nobody";
}

// servePty: takes the socket's path over and removes the old snapshot.
export function serve() {
  if (mine !== "starting") return;
  socket = "mine";
  snapshot = "nobody";
  mine = "serving";
}

export function end() {
  if (mine !== "serving") return;
  snapshot = "mine";
  socket = "nobody";
  mine = "ended";
}

// firstLook: the socket's reply, else the snapshot; either counts only when it carries this start's name.
export function look() {
  if (answer !== "nobody") return;
  if (socket === "mine") answer = "mine";
  else if (snapshot === "mine") answer = "mine";
}

export const theAnswerIsMine = () => answer !== "earlier";
export const anEndedStartCanBeAnswered = () => mine !== "ended" || snapshot === "mine";
