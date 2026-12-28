// Who dials while no dial opens: DialBudget.acquire and watch (apps/web/src/connection/relay-dial-budget.ts, #5381).
// Three machines on one relay; the view may be on a machine that needs no relay. Time is only whether a turn has passed. Bounds: the network changes at most twice, the view at most three times.
type Machine = "a" | "b" | "c";
/** "lost" left while the network was away: it may still fail after it is back. */
type Dial = "idle" | "waits" | "flying" | "lost" | "open";

let online = false;
let changes = 0;
let view: Machine | "none" = "c";
let views = 0;
/** What the page believes: the last dial that said something did not open. */
let unreached = false;
/** No machine out of view has dialed for a turn; the dials of the one in view do not count. */
let turnPassed = true;
let a: Dial = "idle";
let b: Dial = "idle";
let c: Dial = "idle";
/** A dial that went off before another one opened no longer says anything when it fails. */
let aOld = false;
let bOld = false;
let cOld = false;
/** A machine out of view dialed though the relay was not reached and somebody had just asked. */
let crowded = false;

const dialOf = (m: Machine): Dial => (m === "a" ? a : m === "b" ? b : c);
const oldOf = (m: Machine): boolean => (m === "a" ? aOld : m === "b" ? bOld : cOld);
const setDial = (m: Machine, dial: Dial) => {
  if (m === "a") a = dial;
  else if (m === "b") b = dial;
  else c = dial;
};
const setOld = (m: Machine, old: boolean) => {
  if (m === "a") aOld = old;
  else if (m === "b") bOld = old;
  else cOld = old;
};
const mayDial = (m: Machine): boolean => !unreached || view === m || turnPassed;

export const wants = (m: Machine) => {
  if (dialOf(m) === "idle") setDial(m, "waits");
};
export const goes = (m: Machine) => {
  if (dialOf(m) !== "waits" || !mayDial(m)) return;
  if (unreached && view !== m && !turnPassed) crowded = true;
  if (view !== m) turnPassed = false;
  setDial(m, online ? "flying" : "lost");
  setOld(m, false);
};
export const ends = (m: Machine, reached: boolean) => {
  const dial = dialOf(m);
  if (dial !== "flying" && dial !== "lost") return;
  if (reached ? !online : online && dial === "flying") return;
  if (reached) {
    unreached = false;
    aOld = true;
    bOld = true;
    cOld = true;
    setDial(m, "open");
    return;
  }
  if (!oldOf(m)) {
    if (!unreached) turnPassed = false;
    unreached = true;
  }
  setDial(m, "idle");
};
export const turnPasses = () => {
  turnPassed = true;
};
export const networkChanges = () => {
  if (changes === 2) return;
  changes += 1;
  online = !online;
  if (!online) {
    if (a === "open") a = "idle";
    if (b === "open") b = "idle";
    if (c === "open") c = "idle";
  }
};
export const viewMoves = (to: Machine | "none") => {
  if (views === 3 || to === view) return;
  views += 1;
  view = to;
};

/** While the relay is not reached, only the machine in view and one other per turn dial. */
export const oneAsksForAll = () => !crowded;
/** The machine in view is never held back. */
export const theOneInViewGoes = () => view === "none" || dialOf(view) !== "waits" || mayDial(view);
/** An open connection proves that the relay is reached: nobody waits beside one. */
export const nobodyWaitsBesideAnOpenOne = () =>
  !(unreached && online && (a === "open" || b === "open" || c === "open"));
