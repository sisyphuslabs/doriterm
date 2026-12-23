// SessionResumer (apps/web/src/connection/session-resume.ts): #run dials, resumes the session over that socket, and waits
// between failures, until the session is carried on, given up or stopped. A hidden page parks the loop. now() replaces
// the dial in flight but lets a resume already on its socket finish. Backoff lengths, the budget's clock and the 4404
// ladder are left out: `spent` says only that the budget has run out since the last wake.
// at: 0 not started, 1 top of the loop, 2 redial, 3 resume, 4 backoff, 5 parked, 6 over.
let at = 0;
let hidden = false;
let stopped = false;
let spent = false;
let forced = false;
let replaced = false;
let timer = false;
let carried = 0;
let abandoned = 0;
let afterStop = false;
let gaveUpHidden = false;

const stops = () => {
  if (!stopped) return false;
  at = 6;
  return true;
};
export const start = () => {
  if (at === 0 && !stopped) at = 1;
};
// The top of the loop runs to its first await: parked, or a dial out.
export const loop = () => {
  if (at !== 1 || stops()) return;
  if (hidden && !forced) {
    at = 5;
    return;
  }
  forced = false;
  replaced = false;
  at = 2;
};
export const dialed = () => {
  if (at !== 2 || stops()) return;
  at = replaced ? 1 : 3;
};
export const resumed = () => {
  if (at !== 3) return;
  at = 6;
  if (stopped) return;
  carried += 1;
};
export const failed = (kind: "transient" | "final") => {
  if ((at !== 2 && at !== 3) || stops()) return;
  if (at === 2 && replaced) {
    at = 1;
    return;
  }
  if (kind === "final" || (!hidden && spent)) {
    at = 6;
    abandoned += 1;
    if (kind !== "final" && hidden) gaveUpHidden = true;
    if (stopped) afterStop = true;
    return;
  }
  at = hidden ? 5 : 4;
  timer = !hidden;
};
export const backoffEnds = () => {
  if (at !== 4 || !timer) return;
  timer = false;
  at = 1;
};
export const budgetRunsOut = () => {
  if (at !== 0 && at !== 6 && !hidden) spent = true;
};
// watchReconnectVisibility: hiding pauses the backoff, showing ends a wait.
export const hide = () => {
  hidden = true;
  timer = false;
};
export const show = () => {
  if (!hidden) return;
  hidden = false;
  if (at === 4 || at === 5) {
    spent = false;
    at = 1;
  }
};
// The person asks again, or the page can work again.
export const now = () => {
  if (at === 0 || at === 6 || stopped) return;
  forced = true;
  spent = false;
  if (at === 2) replaced = true;
  if (at === 4 || at === 5) {
    timer = false;
    at = 1;
  }
};
export const stop = () => {
  if (stopped) return;
  stopped = true;
  timer = false;
  if (at === 4 || at === 5) at = 6;
};

export const oneOutcome = () => carried + abandoned <= 1;
export const stopEndsQuietly = () => !afterStop;
export const hiddenPageNeverGivesUp = () => !gaveUpHidden;
// Every wait on a page someone is looking at has something that ends it.
export const visibleWaitEnds = () => hidden || (at !== 5 && (at !== 4 || timer));
