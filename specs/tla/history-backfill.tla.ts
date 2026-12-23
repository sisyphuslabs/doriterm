// catchUp (apps/web/src/terminal/history-backfill.ts): a reattach adds to the view the rows that left the core's screen
// while its line was down. A row is its number in the program's output, counted as it scrolls into the core's history.
// The view's history ends at row 1. The core paints the screen as of `painted`, and the program keeps printing while the
// history is read: two reads per try, one with history and one without, which must show the same screen. The core holds
// the newest KEPT rows, and the first step asks for fewer than that. Lines, wraps, resizes and repeated text are left to
// history-backfill.test.ts.
const VIEW_END = 1;
const KEPT = 3;
let printed = 1;
let painted = 0;
let step = 0;
let tries = 0;
let above = -1;
let from = 0;
let to = 0;
let outcome = "";

const finish = (kind: string, first: number, last: number) => {
  // scrolledSinceRepaint: rows the repaint draws again are cut from the end of what was read.
  const end = kind === "recovered" && last > painted ? painted : last;
  outcome = kind;
  from = first;
  to = end;
};

export const print = () => {
  if (printed < 6) printed += 1;
};
// The attach is answered with a paint of the screen, and the first reads go out behind it.
export const attach = () => {
  if (painted !== 0) return;
  painted = printed;
  step = 1;
};
export const readWithHistory = () => {
  if (step === 0 || above !== -1 || outcome !== "") return;
  above = printed;
};
export const readScreen = () => {
  if (above === -1 || outcome !== "") return;
  const same = above === printed;
  const last = above;
  above = -1;
  if (!same) {
    tries += 1;
    if (tries === 3) finish("unknown", 0, 0);
    return;
  }
  tries = 0;
  const held = step === 1 ? 1 : KEPT;
  const first = last > held ? last - held + 1 : 1;
  // missedLines finds the view's newest row in the read, or the read does not reach back that far.
  if (first <= VIEW_END) finish("recovered", VIEW_END + 1, last);
  else if (step === 1) step = 2;
  else finish("gap", first, last > painted ? painted : last);
};

export const recoveredIsExact = () => outcome !== "recovered" || (from === VIEW_END + 1 && to === painted);
export const nothingDrawnTwice = () => outcome === "" || to <= painted;
export const gapOnlyWhenRowsAreGone = () => outcome !== "gap" || printed - KEPT + 1 > VIEW_END;
export const largestReadSettles = () => step <= 2 && tries <= 3;
