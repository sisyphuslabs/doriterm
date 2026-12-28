// dt.agents.wait() in skills/doriterm/scripts/src/child-wait.ts and child-facts.ts: two children that finish turns,
// block, exit and are removed, and a caller whose wait is cut off, its answer lost, and run again with its last cursor.
// The core marks news as seen when it makes its answer, whoever gets it; the wait must answer from the cursor instead.
// Left out: a machine that is away (its children keep their cursor entry) and a kept program that is started again.
type Child = "a" | "b";
type Facts = { turn: number; said: number; status: "working" | "blocked" | "idle"; finished: boolean; gone: boolean };
type Row = { a: boolean; b: boolean };

const NEW: Facts = { turn: 0, said: 0, status: "working", finished: false, gone: false };

let now: Record<Child, Facts> = { a: NEW, b: NEW };
// How much has happened to each, and how much of it the caller was told: the truth the facts must match.
let happened: Record<Child, number> = { a: 0, b: 0 };
let told: Record<Child, number> = { a: 0, b: 0 };
let cursor: Record<Child, Facts> = { a: NEW, b: NEW };
let seen: Record<Child, Facts> = { a: NEW, b: NEW };
let pc: "between" | "subscribed" | "waiting" | "answered" = "between";
let woken = false;
let shown: Record<Child, Facts> = { a: NEW, b: NEW };
let shownHappened: Record<Child, number> = { a: 0, b: 0 };
let rows: Row = { a: false, b: false };
let lost = 0;
let missed = false;
let repeated = false;

const trustsSeenMark = false;
// Two turns show a turn that was missed under a newer one; the other child needs one to be told beside it.
const TURNS: Record<Child, number> = { a: 2, b: 1 };

const isNews = (was: Facts, is: Facts) => {
  if (was.gone) return false;
  if (is.gone || is.finished) return !was.finished;
  return (is.status === "blocked" && is.said !== was.said) || is.turn !== was.turn;
};
const running = (id: Child) => !now[id].finished && !now[id].gone;

export function leaveWorking(id: Child, status: "blocked" | "idle") {
  if (!running(id) || now[id].status !== "working" || now[id].turn >= TURNS[id]) return;
  now[id] = { ...now[id], turn: now[id].turn + 1, said: now[id].said + 1, status };
  happened[id]++;
  woken = pc !== "between";
}

export function workAgain(id: Child) {
  if (!running(id) || now[id].status === "working") return;
  now[id] = { ...now[id], said: now[id].said + 1, status: "working" };
}

export function exit(id: Child) {
  if (!running(id)) return;
  now[id] = { ...NEW, finished: true };
  happened[id]++;
  woken = pc !== "between";
}

export function remove(id: Child) {
  if (!now[id].finished || now[id].gone) return;
  now[id] = { ...now[id], gone: true };
  woken = pc !== "between";
}

export function subscribe() {
  if (pc !== "between") return;
  pc = "subscribed";
}

// Reads what the core shows. News ends the wait, and so does the clock; else it waits for the next event.
export function read(timedOut: boolean) {
  if (pc !== "subscribed" && !(pc === "waiting" && (woken || timedOut))) return;
  woken = false;
  const since = trustsSeenMark ? seen : cursor;
  const found = { a: isNews(since.a, now.a), b: isNews(since.b, now.b) };
  if (!found.a && !found.b && !timedOut) {
    pc = "waiting";
    return;
  }
  rows = found;
  shown = { a: now.a, b: now.b };
  shownHappened = { a: happened.a, b: happened.b };
  if (trustsSeenMark) seen = { a: now.a, b: now.b };
  pc = "answered";
}

// The caller handles every row of an answer it got, and keeps its cursor.
function take() {
  const due = { a: shownHappened.a !== told.a, b: shownHappened.b !== told.b };
  if ((due.a && !rows.a) || (due.b && !rows.b)) missed = true;
  if ((rows.a && !due.a) || (rows.b && !due.b)) repeated = true;
  cursor = { a: shown.a, b: shown.b };
  told = { a: shownHappened.a, b: shownHappened.b };
}

export function reply(arrives: boolean) {
  if (pc !== "answered") return;
  if (!arrives && lost >= 1) return;
  if (arrives) take();
  else lost++;
  pc = "between";
  woken = false;
  shown = { a: NEW, b: NEW };
  shownHappened = { a: 0, b: 0 };
  rows = { a: false, b: false };
}

// The tool call that waits is ended at any moment, and nothing it held is left.
export function cutOff() {
  if (pc !== "subscribed" && pc !== "waiting") return;
  pc = "between";
  woken = false;
}

export const noAnswerLeavesNewsOut = () => !missed;
export const aHandledRowIsNotRepeated = () => !repeated;
export const noWaitSleepsOnNews = () =>
  pc !== "waiting" || woken || (!isNews(cursor.a, now.a) && !isNews(cursor.b, now.b));
