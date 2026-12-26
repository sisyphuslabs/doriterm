// apps/web/perf/typing.ts::pasteBlock. One invocation, fresh terminal, confirmation, echo and output.
// Adjacent .term-row nodes concatenate without a separator; a space inside the marker is not a wrap.
let clicked = false;
let listening = true;
let polling = true;
let echo = 0; // 1: interrupted, 2: full, 3: not visible
let mirror = false; // a matching input field outside the grid
let output = 0; // 1: partial, 2: gap, 3: whole, 4: wrapped
let gridContains = false; // .term-grid.textContent.includes(end)
let sampled = false;
let past = false;
let queued = false;
let samples = 0;
let rejected = false;

export const confirm = () => {
  if (listening && !clicked) {
    clicked = true;
    sampled = false;
  }
};

export const inputMirror = () => {
  if (polling && !mirror) mirror = true;
};

const showEcho = (kind: number) => {
  if (polling && clicked && echo === 0) echo = kind;
};
export const interrupted = () => showEcho(1);
export const full = () => showEcho(2);
export const invisible = () => showEcho(3);

const show = (kind: number, contains: boolean) => {
  if (polling && echo !== 0 && output < 2) {
    output = kind;
    gridContains = contains;
    sampled = false;
  }
};
export const partial = () => show(1, false);
export const gap = () => show(2, false);
export const wrapped = () => show(4, true);
export const whole = () => show(3, true);

// look() runs once per rAF while polling. The displayed match takes precedence over the elapsed deadline.
const look = (expired: boolean) => {
  if (!polling) return;
  sampled = true;
  past = expired;
  if (clicked && gridContains) {
    listening = false;
    polling = false;
    queued = true;
  } else if (expired) {
    listening = false;
    polling = false;
    rejected = true;
  }
};
export const frame = () => look(false);
export const deadlineFrame = () => look(true);

// MessageChannel callback registered with {once:true} on the matching frame.
export const message = () => {
  if (queued && samples < 2) {
    queued = false;
    samples++;
  }
};

export const noFalseHit = () => (!queued && samples === 0) || (clicked && output >= 3);
export const acceptsOutput = () => !sampled || output < 3 || queued || samples > 0;
export const missingTimesOut = () => !past || output >= 3 || rejected;
export const oneResult = () => samples <= 1 && (!rejected || (!queued && samples === 0));
export const cleanStop = () => listening === polling && (polling || queued || samples > 0 || rejected);
