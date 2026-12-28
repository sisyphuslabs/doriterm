// offered() in skills/doriterm/scripts/src/mesh.ts: the host holds one offer and a new one voids it, so one client's
// enrollments (a, b) and its invite (i) open theirs in turn. An invite's turn ends once its link is handed out: a later
// offer voids it, as mesh.md says. Neither remote reports its hostId, so each enrollment takes the one member that was
// not listed when its turn began, and looks until the host answers before its turn ends (enroll.ts, enroll-member.ts).
// The welcome a joining host waits for holds its own record, so the member is listed before the remote step ends. Left
// out: offers another client or the app opens, machines that join by another way, expiry, and a host that answers no
// look until the enrollment's deadline.
type Caller = "a" | "b" | "i";
let phase = { a: "waiting", b: "waiting", i: "waiting" };
let turn: "free" | Caller = "free";
let held: "none" | Caller = "none";
let refused = false;
let member = { a: false, b: false };
// Whether the other enrollment's machine was already a member when this one's turn began.
let otherKnown = { a: false, b: false };
let ambiguous = false;
const other = (id: "a" | "b") => (id === "a" ? "b" : "a");

export function open(id: Caller) {
  if (phase[id] !== "waiting") return;
  if (turn !== "free") return;
  held = id;
  if (id === "i") {
    phase[id] = "done";
    return;
  }
  turn = id;
  phase[id] = "using";
  otherKnown[id] = member[other(id)];
}

export function join(id: "a" | "b") {
  if (phase[id] !== "using") return;
  if (held !== id) refused = true;
  held = "none";
  member[id] = true;
  phase[id] = "joined";
}

// A look the host does not answer changes nothing: the turn is kept and it looks again.
export function look(id: "a" | "b") {
  if (phase[id] !== "joined") return;
  // Two new members at once are ambiguous, an error (joinedHostId()).
  if (member[other(id)] && !otherKnown[id]) ambiguous = true;
  phase[id] = "done";
  turn = "free";
}

export function fail(id: "a" | "b") {
  if (phase[id] !== "using") return;
  phase[id] = "done";
  turn = "free";
}

export const noEnrollmentJoinsWithAVoidedLink = () => !refused;
export const theTurnIsHeldOnlyWhileInUse = () =>
  turn === "free" || (turn !== "i" && (phase[turn] === "using" || phase[turn] === "joined"));
export const eachEnrollmentKnowsItsMachine = () => !ambiguous;
