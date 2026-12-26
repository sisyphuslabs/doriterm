// Ensures a detached viewer cannot apply stale snapshot updates from an older epoch.
let epoch = 0;
let attached = false;
let attachedEpoch = 0;
let retryCount = 0;

export const attach = () => {
  if (!attached && epoch < 3) {
    epoch += 1;
    attached = true;
    attachedEpoch = epoch;
    retryCount = 0;
  }
};

export const detach = () => {
  if (attached) {
    attached = false;
    retryCount = 0;
  }
};

export const scheduleRetry = () => {
  if (attached && retryCount < 2) {
    retryCount += 1;
  }
};

export const attachedEpochMatches = () => !attached || attachedEpoch === epoch;
export const noRetriesWhileDetached = () => attached || retryCount === 0;
