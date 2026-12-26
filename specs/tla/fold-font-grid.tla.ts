// One mounted phone terminal, a quick reversal without a tablet remount, no new output or cell-size change.
// #2475: a 38 x 36 screen of unwrapped lines shrinks to 72 x 30 in the unpinned open box. Growing it back
// leaves the transcript's last line on row 30. Rows distinguish the two boxes; marker is one-based.
let phase = "folded";
let box = 36;
let rows = 36;
let marker = 36;

// useTerminalFont schedules the config's first measurement. Up to two loadingdone events can follow,
// including after the frame ran, the phone folded back or the hold ended.
let generation = 1;
let faces = 1;
let measured = 0;
let frames = 1;

const fitGrid = () => {
  if (box < rows) marker = box;
  rows = box;
};
const apply = () => {
  fitGrid();
  measured = faces;
};
export const fontDone = () => {
  if (phase === "disposed" || generation === 3) return;
  generation++;
  faces = generation; // face-scales.ts: forgetMeasuredFaces invalidates even when a frame is pending.
  if (frames === 0) frames++;
};
export const frame = () => {
  // window.resize and grid-hold.ts's afterPinReads microtask run before animation frame callbacks.
  if (frames === 0 || phase === "opening") return;
  frames--;
  apply();
};
export const dispose = () => {
  phase = "disposed";
  frames = 0;
};

export const unfold = () => {
  if (phase !== "folded") return;
  phase = "opening";
  box = 30;
};
export const resizeAndPin = () => {
  if (phase !== "opening") return;
  phase = "pinned";
  box = 36;
};
export const foldBack = () => {
  if (phase !== "pinned") return;
  phase = "returning";
};
// GridHold.end unpins on one frame and releases on the next. The resize observer or release fits the box.
export const unpin = () => {
  if (phase !== "returning") return;
  phase = "unpinned";
  box = 36;
};
export const release = () => {
  if (phase !== "unpinned") return;
  fitGrid();
  phase = "released";
};

export const oneFrame = () => frames <= 1;
export const noOrphan = () => phase !== "disposed" || frames === 0;
export const currentOrQueued = () => phase === "disposed" || frames > 0 || measured === generation;
export const bottomRetained = () => phase !== "released" || (rows === 36 && marker === rows);
