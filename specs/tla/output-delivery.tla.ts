// output-delivery.ts, before OutputPacer. One history read; three DATA frames: P (reset and partial
// paint), QS (the paint ends at Q, then its live suffix S), L (later reset). 1 and 2 are SIZE_CONTROL.
// H begins the replay; [ ] surround the old-size paint and its forced write. + is an inserted shape.
let wire = "";
let frames = 0;
let notices = 0;
let waiting = "";
let paintChunks = 0;
let taller = false;
let answered = false;
// The view can close without a replacement (1), be replaced (2) or unmount (3). Only 0 owns credit.
let owner = 0;
let decidedBy = -1;
let live = false;
let held = "";
let submitted = "";
let clipboard = "";
let early = "";
let debt = "";
let drawn = "";
let drawnAtClose = "";
let returned = "";

const payload = (record: string) => record.replace("1", "").replace("2", "");
const deliver = (bytes: string, credited: boolean) => {
  const shaped = bytes.replace("P", "P+").replace("L", "L+");
  submitted += shaped;
  if (!credited) debt += bytes;
};

export const data = () => {
  if (owner !== 0 || frames === 3) return;
  const chunk = frames === 0 ? "P" : frames === 1 ? "QS" : "L";
  wire += chunk;
  frames++;
  if (live) {
    clipboard += chunk;
    deliver(chunk, false);
    return;
  }
  // Collection credits the whole arriving frame even when the end mark splits it.
  if (frames <= 2) early += chunk;
  if (frames === 2) {
    waiting += "Q";
    paintChunks = waiting.length;
    waiting += "S";
  } else waiting += chunk;
};
export const size = () => {
  if (owner !== 0 || notices === 2) return;
  const step = notices === 0 ? "1" : "2";
  notices++;
  wire += step;
  if (live) submitted += step;
  else waiting += step;
};
export const grow = () => {
  if (taller || answered) return;
  taller = true;
};

const finish = () => {
  decidedBy = owner;
  if (owner === 2 || owner === 3) return;
  held = payload(wire);
  live = true;
  if (paintChunks > 0 && taller) {
    const paint = waiting.slice(0, paintChunks);
    waiting = waiting.slice(paintChunks);
    submitted += "[H";
    for (const token of paint) {
      if (token !== "1" && token !== "2") deliver(token, true);
    }
    submitted += "]";
    for (const token of paint) {
      if (token === "1" || token === "2") submitted += token;
    }
  } else submitted += "H";
  for (const token of waiting) {
    if (token === "1" || token === "2") submitted += token;
    else deliver(token, token !== "L");
  }
  waiting = "";
};
export const reply = () => {
  if (answered) return;
  answered = true;
  if (taller && frames < 2 && owner === 0) return;
  finish();
};
// The promise may resume after the stream has closed or another stream has taken its place.
export const resume = () => {
  if (!answered || decidedBy !== -1 || (frames < 2 && owner === 0)) return;
  finish();
};
export const retire = (reason: 1 | 2 | 3) => {
  if (owner !== 0) return;
  owner = reason;
  drawnAtClose = drawn;
};
// Collapse pacing and the coalescer's quiet window into one drain (output-pacer-credit.tla.ts).
export const drain = () => {
  if (!debt) return;
  drawn += debt;
  if (owner === 0) returned += debt;
  debt = "";
};

export const immediateReply = () => !answered || taller || decidedBy !== -1;
export const mountedOwner = () => live === (decidedBy === 0 || decidedBy === 1);
export const completePaint = () => !live || !taller || decidedBy === 1 || held.includes("Q");
export const orderedPaintAndSizes = () => {
  if (!live) return submitted === "" && waiting === wire;
  // At the old size draw only the complete paint. All other tokens retain their original order.
  const expected =
    taller && held.includes("Q") ? "[HP+Q]" + wire.replace("P", "").replace("Q", "") : "H" + wire.replace("P", "P+");
  return waiting === "" && submitted === expected.replace("L", "L+");
};
export const liveClipboard = () => (live ? held + clipboard === payload(wire) : clipboard === "");
export const collectionCredit = () => early === (live ? held : payload(wire)).replace("L", "");
export const exactWireDebt = () => (live ? early + drawn + debt === payload(wire) : drawn + debt === "");
export const noLateCredit = () => returned === (owner === 0 ? drawn : drawnAtClose);
