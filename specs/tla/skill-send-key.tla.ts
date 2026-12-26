// term.send(text, { key }) in skills/doriterm/scripts/src: two callers, two tries each, one key, one terminal.
// claimKey (send-guard.ts) decides who types. A caller that dies, or loses the reply, after its claim landed leaves
// the claim: every later send with the key reads `duplicate` and nobody types. That key never types twice, but its
// text may be missing, so `duplicate` is documented as "taken: read the terminal", not as delivered.
// Left out: marks written by an SDK older than the claim, and the first caller's text being typed only in part.
type Who = "a" | "b";
type Pc = "between" | "read" | "claimed" | "lost" | "refused" | "dead";

let pc: Record<Who, Pc> = { a: "between", b: "between" };
let tries: Record<Who, 0 | 1 | 2> = { a: 0, b: 0 };
let claim = { a: false, b: false };
let program: "blocked" | "ready" = "blocked";
let typed = 0;
let abandoned = false;
let baseless = false;

const otherOf = (id: Who): Who => (id === "a" ? "b" : "a");

// getTerminal, then claimKey's first look at the labels.
export function read(id: Who) {
  if (pc[id] !== "between" || tries[id] === 2) return;
  tries[id] = tries[id] === 0 ? 1 : 2;
  if (!claim.a && !claim.b) {
    pc[id] = "read";
    return;
  }
  if (typed === 0 && !abandoned && pc[otherOf(id)] === "between") baseless = true;
}

// terminal.label: hc writes one claim at a time and replies with them all.
export function mark(id: Who, reply: "arrives" | "is lost") {
  if (pc[id] !== "read") return;
  claim[id] = true;
  if (reply === "is lost") {
    abandoned = true;
    pc[id] = "between";
    return;
  }
  pc[id] = claim[otherOf(id)] ? "lost" : "claimed";
}

// terminal.send: hc refuses before it types, or types; then the reply arrives or is lost.
export function type(id: Who) {
  if (pc[id] !== "claimed") return;
  if (program === "blocked") {
    pc[id] = "refused";
    return;
  }
  typed++;
  pc[id] = "between";
}

// releaseKey, by a loser of the race or by a sender the core refused.
export function release(id: Who) {
  if (pc[id] !== "lost" && pc[id] !== "refused") return;
  claim[id] = false;
  pc[id] = "between";
}

export function die(id: Who) {
  if (pc[id] === "dead") return;
  if (claim[id] && typed === 0) abandoned = true;
  pc[id] = "dead";
}

export function programChanges() {
  program = program === "blocked" ? "ready" : "blocked";
}

const settled = (id: Who) => pc[id] === "between" || pc[id] === "dead";

export const typedAtMostOnce = () => typed <= 1;
export const anUntypedKeyIsFree = () =>
  typed > 0 || abandoned || !settled("a") || !settled("b") || (!claim.a && !claim.b);
export const aDuplicateHasASender = () => !baseless;
