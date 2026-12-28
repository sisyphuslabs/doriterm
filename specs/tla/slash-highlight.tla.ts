// The slash menu's highlight, moved in the browser at once (#4689). Behind each letter the browser sends a marker, in
// order with the keys. The extension answers with its list, its position, the last marker it met and the arrows it took
// since. The browser replays its later arrows on an answer to its newest marker, and only shows any other answer as it is.
// Two lists: the one for the first letters has 3 commands, the one after a further letter has 2.
const SIZE = [3, 2];

// Keys on their way: 1 Down, 2 Up, 3 a letter, 4 Enter, 5 a marker.
let keys: number[] = [];
let online = true;
// Keys waiting in the browser while the link is down; they are sent after it, or dropped when it takes too long.
let held: number[] = [];
let drops = 0;
// The extension: its list, its position, the markers it met, the arrows since the last one, what it picked.
let list = 0;
let at = 0;
let met = 0;
let handled = 0;
let picked = -1;
// One answer on its way: [list, position, markers met, arrows since], or none.
let answer: number[] = [];
let dirty = false;
// The browser: the last answer, its newest marker, the arrows it took since, and a marker still owed after a drop.
let seenList = 0;
let seenAt = 0;
let seenMet = 0;
let seenHandled = 0;
let marker = 0;
let arrows: number[] = [];
let owed = false;
let presses = 0;
let letters = 0;
// What was highlighted when Enter was pressed; -1 while the browser could not know it.
let pressedOn = -1;
let entered = false;

const move = (position: number, key: number, size: number): number => (position + (key === 1 ? 1 : size - 1)) % size;
const current = (): boolean => seenMet === marker && !owed;
const shown = (): number =>
  current() ? arrows.slice(seenHandled).reduce((position, key) => move(position, key, SIZE[seenList]), seenAt) : seenAt;

const send = (key: number): void => {
  if (online) keys.push(key);
  else held.push(key);
};
const arrow = (key: number): void => {
  if (entered || presses >= 3) return;
  presses++;
  arrows.push(key);
  send(key);
};
export const pressDown = (): void => arrow(1);
export const pressUp = (): void => arrow(2);
export const pressLetter = (): void => {
  if (entered || letters >= 1) return;
  letters++;
  send(3);
  send(5);
  marker++;
  arrows = [];
};
export const pressEnter = (): void => {
  if (entered) return;
  entered = true;
  pressedOn = current() ? seenList * 10 + shown() : -1;
  send(4);
};

export const linkDrops = (): void => {
  if (drops === 0) online = false;
};
export const heldExpires = (): void => {
  if (online || held.length === 0) return;
  // The markers in it go too: the browser starts a new one, sent once the link is back.
  if (held.includes(4)) pressedOn = -1;
  held = [];
  owed = true;
};
export const linkReturns = (): void => {
  if (online) return;
  online = true;
  drops++;
  if (owed) {
    marker++;
    arrows = [];
    owed = false;
    keys = keys.concat([5]);
  } else keys = keys.concat(held);
  held = [];
};

export const extensionReads = (): void => {
  if (keys.length === 0 || picked >= 0) return;
  const key = keys.shift();
  if (key === 4) {
    picked = list * 10 + at;
    return;
  }
  if (key === 5) {
    met = marker - keys.filter((later) => later === 5).length;
    handled = 0;
  } else if (key === 3) {
    list = 1;
    at = Math.min(at, SIZE[1] - 1);
  } else {
    at = move(at, key, SIZE[list]);
    handled++;
  }
  dirty = true;
};
// The next answer waits until the browser took the last one, so one can stand for many keys.
export const extensionAnswers = (): void => {
  if (!dirty || answer.length > 0 || picked >= 0) return;
  answer = [list, at, met, handled];
  dirty = false;
};
export const browserReads = (): void => {
  if (answer.length === 0) return;
  [seenList, seenAt, seenMet, seenHandled] = answer;
  answer = [];
};

/** Enter picks the command that was highlighted when it was pressed. */
export const enterPicksShown = (): boolean => picked < 0 || pressedOn < 0 || picked === pressedOn;
/** With nothing on its way either way, both sides are on the same command. */
export const settledAgree = (): boolean =>
  entered || !online || keys.length > 0 || dirty || answer.length > 0 || (seenList === list && shown() === at);
/** The highlight is always on a command of the list on screen. */
export const inList = (): boolean => shown() >= 0 && shown() < SIZE[seenList];
