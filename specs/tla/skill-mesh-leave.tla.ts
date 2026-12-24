// mesh.leave() in skills/doriterm/scripts/src/mesh.ts: the host collects confirmations for WINDOW ticks, deletes its
// mesh state and only then replies, while the caller's own timer runs. Left out: a host that is stuck, which the timer
// is for, and one that dies before it replies.
const WINDOW = 3;
const BUDGET = 4;

let now = 0;
let host: "pushing" | "left" | "replied" = "pushing";
let caller: "waiting" | "answered" | "timeout" = "waiting";

// Time stands still while a step that is due has not been taken.
export function tick() {
  if (now > BUDGET || host === "left") return;
  if (host === "pushing" && now >= WINDOW) return;
  if (caller === "waiting" && now >= BUDGET) return;
  now++;
}

export function everyMemberConfirms() {
  if (host === "pushing") host = "left";
}

export function windowEnds() {
  if (host === "pushing" && now >= WINDOW) host = "left";
}

export function reply() {
  if (host !== "left") return;
  host = "replied";
  if (caller === "waiting") caller = "answered";
}

export function callerGivesUp() {
  if (caller === "waiting" && now >= BUDGET) caller = "timeout";
}

export const aFinishedLeaveIsReported = () => host !== "replied" || caller === "answered";
