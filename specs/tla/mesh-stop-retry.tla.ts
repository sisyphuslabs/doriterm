// apps/host/src/mesh/reconciler.ts: two views (1, 2), 0 means no view. Start with one reconcile queued.
let requested = 1;
let latest = 1;
let queued = true;
let running = 0;
let finishing = false;
let stuck = false;
let stopped = false;
let timers = 0;
// Observe which run armed the timer, even when its callback has left the cancellable queue.
let armedFor = 0;
let due = 0;
let obsoleteRun = false;

// MeshDriver supplies views while running. Reconciler.reconcile coalesces requests until #next reads #latest.
export const refresh = (renamed: boolean) => {
  if (stopped) return;
  requested = renamed ? 2 : 1;
  latest = requested;
  queued = true;
};
export const next = () => {
  if (running !== 0 || !queued) return;
  queued = false;
  if (latest === 0) return;
  running = latest;
  obsoleteRun = stopped || running !== requested;
};

// #stick or successful add. Another reservation and the final list read may still be outstanding.
export const result = (blocked: boolean) => {
  if (running === 0 || finishing) return;
  stuck = blocked;
  finishing = true;
};

// #run completes its last await, then #armRetry replaces the previous timer synchronously.
export const finish = () => {
  if (!finishing) return;
  timers = 0;
  if (latest !== 0 && stuck) {
    timers++;
    armedFor = running;
  }
  finishing = false;
  running = 0;
};

// One ten-minute deadline at a time. A callback already due can arrive after stop or a view change.
export const deadline = () => {
  if (timers === 0 || due !== 0) return;
  timers--;
  due = armedFor;
};
export const deliver = () => {
  if (due === 0) return;
  // #retry asks for the latest view, never the view recorded in due.
  if (latest !== 0) queued = true;
  due = 0;
};

// stop cancels the active timer and clears #latest, not a run in progress or an already dequeued callback.
export const stop = () => {
  stopped = true;
  timers = 0;
  latest = 0;
};

export const noRetainedTimer = () => !stopped || timers === 0;
export const noRestoredView = () => !stopped || latest === 0;
export const newestView = () => stopped || latest === requested;
export const noObsoleteStart = () => !obsoleteRun;
export const singleTimer = () => timers <= 1;
export const noRetryAfterSuccess = () => running !== 0 || stuck || timers === 0;
// Conditional coverage, not fairness: a live stuck member has a running, armed, due or queued retry.
export const retryCovered = () => stopped || !stuck || running !== 0 || timers > 0 || due !== 0 || queued;
