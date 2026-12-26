// Two updates, one shared deadline. A new reader takes a synchronous snapshot on mount.
let readers = 0;
let latest = 0;
let shown = 0;
let pending = false;
let scheduled = 0;
let flushed = 0;
let cancelled = 0;

export const mount = () => {
  if (readers < 2) {
    if (readers === 0) shown = latest;
    readers++;
  }
};
export const publish = () => {
  if (latest < 2) {
    latest++;
    if (readers > 0 && !pending) {
      pending = true;
      scheduled++;
    }
  }
};
export const flush = () => {
  if (pending) {
    pending = false;
    shown = latest;
    flushed++;
  }
};
export const unmount = () => {
  if (readers > 0) {
    readers--;
    if (readers === 0 && pending) {
      pending = false;
      cancelled++;
    }
  }
};
export const noOrphan = () => !pending || readers > 0;
export const currentOrQueued = () => readers === 0 || pending || shown === latest;
export const oneDeadline = () => scheduled === flushed + cancelled + (pending ? 1 : 0);
