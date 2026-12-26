// borrowed() in skills/doriterm/scripts/src/enroll-machine.ts: one enrollment over a machine it adds for itself.
// The core lists the machine once its dial ends, which can be after the add's reply was lost and after the remove was
// refused. Left out: a remove whose own reply is lost, which counts as failed, and a process that dies in between.
let core: "absent" | "dialing" | "listed" | "gone" = "absent";
let caller: "idle" | "adding" | "working" | "removing" | "settled" = "idle";
let told = false;

export function add() {
  if (caller !== "idle") return;
  caller = "adding";
  core = "dialing";
}

export function dialEnds() {
  if (core === "dialing") core = "listed";
}

export function dialFails() {
  if (core !== "dialing") return;
  core = "gone";
  if (caller === "adding") caller = "settled";
}

export function addReplyRead() {
  if (caller === "adding" && core === "listed") caller = "working";
}

export function addReplyLost() {
  if (caller === "adding") caller = "removing";
}

export function workEnds() {
  if (caller === "working") caller = "removing";
}

export function remove() {
  if (caller !== "removing") return;
  if (core === "listed") core = "gone";
  else told = true;
  caller = "settled";
}

export function removeFails() {
  if (caller !== "removing") return;
  told = true;
  caller = "settled";
}

export const theMachineIsGoneOrTheCallerIsTold = () =>
  caller !== "settled" || core === "gone" || core === "absent" || told;
