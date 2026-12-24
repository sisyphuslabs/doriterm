// answerApproval, packages/protocol/src/approval-answer.ts, with holds() of approval-clock.ts: two clients answer one
// prompt. A step is what runs between two awaits. A claim holds for three ticks and the fence stops one tick
// early; the code's margin is a quarter of CLAIM_TTL_MS, not a third.
// Assumed, as the code's own comment does: a key lands within the margin of the fence that let it go. Left out: typed
// text, `retake`, history trimming, and a clock that stands still while a page sleeps.
type Client = "a" | "b";
type Phase = "idle" | "write" | "look" | "fence" | "wire" | "record" | "done";
const TTL = 3;
const MARGIN = 1;
const LAST = 5;

let now = 0;
let shown = true;
let version = 0;
let holder: Client | "none" = "none";
let outcome: "none" | "claimed" | "failed" | "stale" | "sent" = "none";
let phase: { a: Phase; b: Phase } = { a: "idle", b: "idle" };
let read = { a: 0, b: 0 };
let startedAt = { a: 0, b: 0 };
let fencedAt = { a: 0, b: 0 };
// When each client first saw the other's claim, one more than the tick; 0 is never.
let firstSeen = { a: 0, b: 0 };
let landed = 0;
let stray = false;

const settle = (id: Client, next: "failed" | "stale" | "sent") => {
  if (holder !== id || outcome !== "claimed") return;
  outcome = next;
  version++;
};

export function tick() {
  if (now === LAST) return;
  if (phase.a === "wire" && now + 1 - fencedAt.a > MARGIN) return;
  if (phase.b === "wire" && now + 1 - fencedAt.b > MARGIN) return;
  now++;
}

// update(): readRecords, then holds().
export function readClaim(id: Client) {
  if (phase[id] !== "idle") return;
  if (outcome === "sent" || outcome === "stale") {
    phase[id] = "done";
    return;
  }
  if (outcome === "claimed") {
    if (firstSeen[id] === 0) firstSeen[id] = now + 1;
    if (now + 1 - firstSeen[id] < TTL) return;
  }
  startedAt[id] = now;
  read[id] = version;
  phase[id] = "write";
}

// core.setDoc at the version read; a conflict reads again.
export function writeClaim(id: Client) {
  if (phase[id] !== "write") return;
  if (read[id] !== version) {
    phase[id] = "idle";
    return;
  }
  holder = id;
  outcome = "claimed";
  version++;
  phase[id] = "look";
}

// livePrompt.
export function look(id: Client) {
  if (phase[id] !== "look") return;
  if (shown) {
    phase[id] = "fence";
    return;
  }
  settle(id, "stale");
  phase[id] = "done";
}

// holdsFence, right before core.keys.
export function fence(id: Client) {
  if (phase[id] !== "fence") return;
  if (holder === id && outcome === "claimed" && now - startedAt[id] < TTL - MARGIN) {
    fencedAt[id] = now;
    phase[id] = "wire";
    return;
  }
  settle(id, "failed");
  phase[id] = "done";
}

export function keyLands(id: Client) {
  if (phase[id] !== "wire") return;
  if (!shown) stray = true;
  landed++;
  shown = false;
  phase[id] = "record";
}

export function recordSent(id: Client) {
  if (phase[id] !== "record") return;
  settle(id, "sent");
  phase[id] = "done";
}

// The page closes at any await: its claim stays as it was written.
export function vanish(id: Client) {
  if (phase[id] === "wire" || phase[id] === "idle") return;
  phase[id] = "done";
}

export const onePress = () => landed <= 1;
export const noKeyAfterThePrompt = () => !stray;
