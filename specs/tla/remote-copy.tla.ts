// One copy gesture on either of two viewers sharing a PTY. Both receive each output frame.
let requester = 0;
let permit = 0;
let prefixFor = 0;
let writer = 0;
let writes = 0;
let cancelled = false;
let late = false;
let delivered = false;

export const keyHere = () => {
  if (requester === 0) {
    requester = 1;
    permit = 1;
  }
};
export const dragThere = () => {
  if (requester === 0) {
    requester = 2;
    permit = 2;
  }
};
export const broadcastPrefix = () => {
  prefixFor = permit;
};
export const queryOrMalformed = () => {
  prefixFor = 0;
};
export const broadcastTerminator = () => {
  if (prefixFor !== 0 && permit === prefixFor) {
    delivered = true;
    writer = permit;
    writes += 1;
    late = cancelled;
    permit = 0;
    prefixFor = 0;
  }
};
// Timeout, focus loss and a new attach each retire both the request and any partial frame.
export const revoke = () => {
  if (requester !== 0) {
    cancelled = true;
    permit = 0;
    prefixFor = 0;
  }
};
export const exactlyOnceOnDelivery = () => (delivered ? writes === 1 : writes === 0);
export const onlyInitiator = () => !delivered || (writer !== 0 && writer === requester);
export const noStaleAuthority = () => !late && (!cancelled || (permit === 0 && prefixFor === 0));
