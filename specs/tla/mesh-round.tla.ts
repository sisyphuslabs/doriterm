// A machine's return to its mesh: Round (apps/host/src/mesh/round.ts) and the gateway's wait for it.
// Two members, "a" and "b", may each hold records this machine lacks. The only time is a round's limit.
// Bounds: three returns, one waiting session at a time. Omitted: dial budgets, and records that come while connected.
type Member = "a" | "b";
/** "asked" until the member has answered or could not be reached. */
type Turn = "not-asked" | "asked" | "over";

let returns = 0;
/** Whether this machine runs rounds; that can change at any time. */
let withRounds = true;
let changes = 0;
let connected = false;
let running = false;
let limited = false;
let a: Turn = "not-asked";
let b: Turn = "not-asked";
let answered = false;
let aSilent = false;
let bSilent = false;
let waiting = false;
let servedEarly = false;
/** The host settles after a return; its own lines to the members start when that is over. */
let settling = false;
let lineStarted = false;
/** Without a round, a question brings the line forward. */
let lineShown = false;

const serve = () => {
  if (!waiting || running) return;
  waiting = false;
  if (a === "not-asked" && b === "not-asked") return;
  if (!limited && ((a !== "over" && !aSilent) || (b !== "over" && !bSilent))) servedEarly = true;
};
const settle = () => {
  if ((a === "over" || aSilent) && (b === "over" || bSilent)) running = false;
  serve();
};

export const uplinkReturns = () => {
  if (connected || returns === 3) return;
  returns += 1;
  connected = true;
  settling = true;
  lineStarted = false;
  lineShown = false;
  if (!withRounds) {
    // No round: one that still ran from an earlier return ends.
    running = false;
    serve();
    return;
  }
  running = true;
  limited = false;
  answered = false;
  a = "asked";
  b = "asked";
};
export const roundsChange = () => {
  if (changes === 2) return;
  changes += 1;
  withRounds = !withRounds;
};
/** Every return asks the members again. */
export const uplinkDrops = () => {
  connected = false;
  a = "not-asked";
  b = "not-asked";
};
export const turnEnds = (member: Member, reached: boolean) => {
  if ((member === "a" ? a : b) !== "asked") return;
  answered ||= reached;
  if (member === "a") {
    a = "over";
    aSilent = false;
  } else {
    b = "over";
    bSilent = false;
  }
  settle();
};
export const limitPasses = () => {
  if (!running) return;
  if (answered) {
    aSilent ||= a === "asked";
    bSilent ||= b === "asked";
  }
  limited = true;
  running = false;
  serve();
};
/** A member that returned too asks this machine: it is online, and this machine's line to it waits for the settle all the same. */
export const memberAsks = () => {
  if (!connected || lineStarted) return;
  if (withRounds && settling) return;
  if (settling) lineShown = true;
  lineStarted = true;
};
export const settleEnds = () => {
  if (!connected || !settling) return;
  settling = false;
  lineStarted = true;
};
export const memberDials = () => {
  if (!connected) return;
  waiting = true;
  serve();
};

/** A member's session is served once every member that may still answer has, or at the limit. */
export const servesAfterTheRound = () => !servedEarly;
export const waitsOnlyForARound = () => !waiting || running;
export const linesWaitForTheSettle = () => !settling || !lineStarted || lineShown;
/** Somebody answered in every round that found a member silent, so there is always one to wait for. */
export const oneMemberIsWaitedFor = () => !aSilent || !bSilent;
