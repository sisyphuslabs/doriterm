// The journal lock of skills/doriterm/scripts/src/journal-lock.ts with three sessions: tryTake, breakStale once,
// and letGo, whose rename may move another session's lock aside and then puts it back from its owner's claim.
// Left out: the guard breakers take turns through, and a holder that stalls between Held and its write.
type Session = 1 | 2 | 3;

let lock: 0 | Session = 0;
let broken = false;
let claims = { 1: false, 2: false, 3: false };
let phase = { 1: "idle", 2: "idle", 3: "idle" };
let aside = { 1: 0, 2: 0, 3: 0 };

export function take(id: Session) {
  if (phase[id] !== "idle" || lock !== 0) return;
  claims[id] = true;
  lock = id;
  phase[id] = "holding";
}

export function breakStale() {
  if (lock === 0 || broken) return;
  lock = 0;
  broken = true;
}

export function dropClaim(id: Session) {
  if (phase[id] !== "holding") return;
  claims[id] = false;
  phase[id] = "letting go";
}

export function moveAside(id: Session) {
  if (phase[id] !== "letting go") return;
  aside[id] = lock;
  phase[id] = lock === 0 || lock === id ? "done" : "putting back";
  lock = 0;
}

export function putBack(id: Session, owner: Session) {
  if (phase[id] !== "putting back" || aside[id] !== owner) return;
  if (claims[owner] && lock === 0) lock = owner;
  phase[id] = "done";
}

export const noLockOutlivesItsOwner = () => lock === 0 || phase[lock] !== "done";
