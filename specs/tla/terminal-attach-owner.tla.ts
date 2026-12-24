// useTerminalAttach: one mounted view, and up to three attaches, each on a line that stays open: a switch to another line
// of the same core and back. Each attach is 0 not sent, 1 asked, 2 open or 3 closed. A line answers whenever it likes,
// so an earlier attach can be answered after a later one. Loss of a line, which closes its streams, is left out.
type Attempt = 1 | 2 | 3;
let latest = 0;
let mounted = true;
let state = { 1: 0, 2: 0, 3: 0 };
let shown = 0;
let strayOutput = false;

// The ownership check (isCurrent).
const isCurrent = (attempt: Attempt) => mounted && latest === attempt;
const retireShown = () => {
  if (shown === 1) state[1] = 3;
  if (shown === 2) state[2] = 3;
  if (shown === 3) state[3] = 3;
  shown = 0;
};

// The effect attaches on the line it was given; the viewer on the line left behind goes at once.
export const attach = () => {
  if (!mounted || latest === 3) return;
  latest += 1;
  if (latest === 1) state[1] = 1;
  if (latest === 2) state[2] = 1;
  if (latest === 3) state[3] = 1;
  retireShown();
};
export const answer = (attempt: Attempt) => {
  if (state[attempt] !== 1) return;
  if (!isCurrent(attempt)) {
    state[attempt] = 3;
    return;
  }
  state[attempt] = 2;
  shown = attempt;
};
// onData reaches the pane as long as the stream is open.
export const output = (attempt: Attempt) => {
  if (state[attempt] === 2 && attempt !== latest) strayOutput = true;
};
export const unmount = () => {
  if (!mounted) return;
  mounted = false;
  retireShown();
};

export const onlyTheLatestDraws = () => !strayOutput;
export const oneViewerAtTheCore = () => [state[1], state[2], state[3]].filter((s) => s === 2).length <= 1;
export const shownIsOpenAndLatest = () => shown === 0 || shown === latest;
export const noViewerAfterUnmount = () => mounted || (state[1] !== 2 && state[2] !== 2 && state[3] !== 2);
