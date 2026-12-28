// Two callers restore one stopped terminal: startOnce() in
// skills/doriterm/scripts/src/session-claim.ts. hc applies label writes one at a time and answers with every label, so a caller sees each claim
// that landed before its own, and judges by that answer. A claim says "starting", then names the terminal that runs the
// program; whether that one still lives is asked afterwards. Left out: the first look at the listed labels, which only
// refuses sooner, the app, which starts it without a claim, a third caller, and `again: true`, by
// which a caller who read the terminals gives up a claim that never told how its start went.
type Who = "a" | "b";
type Pc = "idle" | "answered" | "starting" | "losing" | "told";
type Claim = "none" | "starting" | "running" | "ended";

let pc: Record<Who, Pc> = { a: "idle", b: "idle" };
let claim: Record<Who, Claim> = { a: "none", b: "none" };
// The other's claim in the answer to this caller's label write.
let saw: Record<Who, Claim> = { a: "none", b: "none" };
let calls = { a: 0, b: 0 };
let programs = 0;
const other = (id: Who): Who => (id === "a" ? "b" : "a");

// terminal.label. A caller's own earlier claim is another claim to its next call.
export function write(id: Who) {
  if (pc[id] !== "idle" || calls[id] === 2) return;
  if (claim[id] === "starting" || claim[id] === "running") return;
  calls[id]++;
  claim[id] = "starting";
  saw[id] = claim[other(id)];
  pc[id] = "answered";
}

// refuseRestored() on that answer; terminal.get tells whether the terminal it names is live now.
export function judge(id: Who) {
  if (pc[id] !== "answered") return;
  const taken = saw[id] === "starting" || (saw[id] === "running" && claim[other(id)] === "running");
  pc[id] = taken ? "losing" : "starting";
}

export function withdraw(id: Who) {
  if (pc[id] !== "losing") return;
  claim[id] = "none";
  pc[id] = "told";
}

// terminal.run answers, refuses, or its reply is lost after the program started or before; a caller may die here too.
export function run(id: Who, outcome: "started" | "refused" | "lostAfter" | "lostBefore") {
  if (pc[id] !== "starting") return;
  if (outcome === "started" || outcome === "lostAfter") programs++;
  if (outcome === "started") claim[id] = "running";
  if (outcome === "refused") claim[id] = "none";
  pc[id] = "told";
}

export function programEnds(id: Who) {
  if (claim[id] !== "running") return;
  claim[id] = "ended";
  programs--;
}

export function callAgain(id: Who) {
  if (pc[id] === "told") pc[id] = "idle";
}

export const theProgramRunsOnce = () => programs <= 1;
