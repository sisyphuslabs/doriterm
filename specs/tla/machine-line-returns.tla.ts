// The line to another machine breaks and comes back, twice at most (#4113, #5885). The core tells of it in two ways that do
// not wait for each other: machine.list (down, then connected), and in the terminal itself (its sentence, then the repaint
// of the viewer it kept, once that is on the new line). One key, typed whenever the person likes. Left out: how long things
// take, a program that prints the core's sentence, and cores before 0.1.21, which print none.
let breaks = 0;
let up = true;
/** The viewer is on the machine's present line; what is written while it is not is lost. */
let live = true;
/** What machine.list has said, and the page heard: down, connected, down, connected. */
let said = 0;
let heard = 0;
/** What the terminal got and the page read: a sentence for each break, and behind each a repaint if the core came to it. */
let repaint1 = false;
let repaint2 = false;
let sentences = 0;
let repaints = 0;

let away = false;
let dead = false;
let repainted = false;
/** 0 not typed, 1 waits in the page, 2 written into the line that is there, 3 written into one that is gone. */
let key = 0;
let told = false;
/** What had waited was written although the core had not come to the viewer, and the page had heard of every break. */
let intoTheGap = false;

const write = () => {
  key = live ? 2 : 3;
};
const release = () => {
  if (up && !live && heard + 1 >= breaks * 2) intoTheGap = true;
  write();
};
/** The page opens a viewer of its own, on the present line, and reads no more of the old one. */
const renew = () => {
  dead = false;
  live = true;
  sentences = breaks;
  repaints = breaks;
};

export const breakLine = () => {
  if (!up || breaks === 2) return;
  up = false;
  live = false;
  breaks += 1;
  said += 1;
};
export const comesBack = () => {
  if (up) return;
  up = true;
  said += 1;
};
export const coreRepaints = () => {
  if (!up || live) return;
  live = true;
  if (breaks === 1) repaint1 = true;
  else repaint2 = true;
};

export const type = () => {
  if (key !== 0) return;
  if (away || dead) key = 1;
  else write();
};
export const hearsDown = () => {
  if (heard === said || heard % 2 !== 0) return;
  heard += 1;
  away = true;
  repainted = false;
  if (key === 3) told = true;
};
export const hearsConnected = () => {
  if (heard === said || heard % 2 !== 1) return;
  heard += 1;
  away = false;
  if (key !== 1) return;
  if (!repainted) {
    if (!up) return;
    renew();
  }
  if (!dead) release();
};
export const readsSentence = () => {
  if (sentences === breaks || (sentences === 1 && repaint1 && repaints === 0)) return;
  sentences += 1;
  dead = true;
  repainted = false;
  if (key === 3) told = true;
};
export const readsRepaint = () => {
  const first = sentences === 1 && repaint1 && repaints === 0;
  const second = sentences === 2 && repaint2 && repaints < 2;
  if (!first && !second) return;
  repaints = sentences;
  // A break the page has heard of and not read of: this repaint is an earlier one's.
  if (!dead || sentences * 2 < heard) return;
  dead = false;
  repainted = true;
  if (key === 1 && !away) release();
};
/** The machine answers, and no repaint came in the second after it. */
export const answersAlone = () => {
  if (!dead || !up || away) return;
  renew();
  if (key === 1) release();
};

/** A key that went into a line that is gone is told of, or a sign of that break is still on its way. */
export const aLostKeyIsTold = () => key !== 3 || told || heard + 1 < breaks * 2 || sentences < breaks;
/** Once the line is there again, what waited for it is not lost for being early. */
export const whatWaitedIsNotWrittenTooEarly = () => !intoTheGap;
