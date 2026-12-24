// apps/web/bench/render-probe.ts and the same sampler in apps/desktop/scripts/perf/page-probes.ts, whose caller clears
// the arrays before each start. One page, atomic JS callbacks, any sequence of starts and stops.
// `recording` is the caller's intent, independent of the probe's handle and the browser's callback queue.
let recording = false;
let pending = 0;
let handle = -1; // null in the probe; alternate valid requests between zero and a positive ID.
let next = 0;
let stamps = "";
let expectedStamps = "";
let tasks = "";
let expectedTasks = "";

const request = () => {
  pending++;
  handle = next;
  next = 1 - next;
};

// benchProbe(true) starts a fresh sample window, even if the previous one was not stopped.
export const start = () => {
  recording = true;
  expectedStamps = "";
  expectedTasks = "";
  stamps = "";
  tasks = "";
  if (handle === -1) request();
};
export const stop = () => {
  recording = false;
  if (handle !== -1) {
    pending--;
    handle = -1;
  }
};

// A paint delivers the queued tick once. Keep the first three symbolic stamps in order, enough for two intervals.
export const paint = (stamp: "a" | "b") => {
  if (recording && expectedStamps.length < 3) expectedStamps += stamp;
  if (!pending) return;
  pending--;
  if (stamps.length < 3) stamps += stamp;
  request();
};
// PerformanceObserver remains installed. Model the first two delivered entries, not their wall-clock start times.
export const observe = (duration: "x" | "y") => {
  if (recording && expectedTasks.length < 2) expectedTasks += duration;
  if (handle !== -1 && tasks.length < 2) tasks += duration;
};

export const stoppedIsIdle = () => recording || (pending === 0 && handle === -1);
export const oneActiveSampler = () => !recording || (pending === 1 && handle !== -1);
export const orderedStamps = () => stamps === expectedStamps;
export const recordedTasks = () => tasks === expectedTasks;
