// One UTC boundary, two tabs, one install. A counter write can finish after a flush
// even though it read the old record before midnight. Flushes share the origin lock.
let open = 1;
let ended = 0;
let queued = 0;
let pending = 0;
let stale = false;
let slowClock = true;
let sent = 0;

export const readYesterday = () => {
  if (open === 1 && slowClock) stale = true;
};

export const finishWrite = () => {
  if (stale) {
    stale = false;
    open = 1;
    ended = 0;
    // The write replaces the counter record, not the separate queue date.
  }
};

export const catchUp = () => {
  slowClock = false;
};

export const flush = () => {
  if (pending !== 0) return;
  if (open === 1) {
    ended = open;
    open = 2;
  }
  if (ended > queued) pending = ended;
  else ended = 0;
};

export const accept = () => {
  if (pending !== 0) {
    queued = pending;
    sent++;
    if (ended === pending) ended = 0;
    pending = 0;
  }
};

export const decline = () => {
  pending = 0;
};

export const oncePerDay = () => sent <= 1;
export const noRetryAfterSuccess = () => pending === 0 || pending > queued;
