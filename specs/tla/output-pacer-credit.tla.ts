// OutputPacer, apps/web/src/terminal/output-pacer.ts. Each letter is half a frame of ordinary PTY data.
// push admits "abc" and "d" once each, in either order; inOrder admits two distinct steps (1, 2).
// Four letters never exceed CATCHUP_THRESHOLD. No replay, synchronized update or resize-answer exception.
let longSent = false;
let shortSent = false;
let steps = 0;
let closed = false;
let visible = true;
let hidden = false;
let frames = 0;
let timers = 0;
let pending = "";
let delivered = "";
let credited = "";
// The input record is independent of batching. Only drop may retire an unwritten suffix.
let required = "";
let afterWrite = true;
let paced = true;
let drained = true;

const data = (record: string) => record.replace("1", "").replace("2", "");
const schedule = () => {
  if (!visible || !pending || frames + timers > 0) return;
  if (hidden) timers++;
  else frames++;
};
const cancel = () => {
  frames = 0;
  timers = 0;
};

const credit = (bytes: string) => {
  credited += bytes;
  if (!data(delivered).startsWith(credited)) afterWrite = false;
};
const deliver = (count: number) => {
  const part = pending.slice(0, count);
  pending = pending.slice(count);
  delivered += part;
  credit(data(part));
};
// A full drain crosses ordered steps in the same turn, unlike a single frame.
const drain = () => {
  deliver(pending.length);
  if (pending) drained = false;
};

export const push = (chunk: "abc" | "d") => {
  if (closed || (chunk === "abc" ? longSent : shortSent)) return;
  if (chunk === "abc") longSent = true;
  else shortSent = true;
  required += chunk;
  pending += chunk;
  schedule();
};
export const inOrder = () => {
  if (steps === 2) return;
  const marker = steps === 0 ? "1" : "2";
  steps++;
  required += marker;
  if (pending) pending += marker;
  else delivered += marker;
};

// A frame takes leading steps, then up to two letters, stopping before the next step.
export const frame = () => {
  if (!frames) return;
  frames--;
  let count = 0;
  let bytes = 0;
  for (const token of pending) {
    if (token === "1" || token === "2") {
      if (bytes > 0) break;
    } else {
      if (bytes === 2) break;
      bytes++;
    }
    count++;
  }
  const before = delivered.length;
  deliver(count);
  const sent = delivered.slice(before);
  const payload = data(sent);
  const atStep = pending.startsWith("1") || pending.startsWith("2");
  // No step after data in one batch; stop early only at a step boundary or an empty queue.
  if (payload.length > 2 || !sent.endsWith(payload)) paced = false;
  if (pending && payload.length < 2 && !(atStep && payload.length > 0)) paced = false;
  schedule();
};
export const hiddenTimer = () => {
  if (!timers) return;
  timers--;
  drain();
};
// Both setVisible and setHidden replace the old callback and drain on a foreground restore.
const reschedule = () => {
  cancel();
  if (visible && !hidden) drain();
  schedule();
};
export const togglePane = () => {
  visible = !visible;
  reschedule();
};
export const toggleApp = () => {
  hidden = !hidden;
  reschedule();
};

// streamClosed ends arrivals but preserves pending work. A new stream can follow writePending or drop.
export const streamClosed = () => {
  closed = true;
};
export const writePending = () => {
  cancel();
  drain();
  closed = false;
};
export const drop = () => {
  required = required.slice(0, delivered.length);
  cancel();
  pending = "";
  closed = false;
};

export const orderedBytesAndSteps = () => delivered + pending === required;
export const exactPostWriteCredit = () => afterWrite && credited === data(delivered);
export const completeDrain = () => drained;
export const oneVisibleScheduler = () =>
  frames + timers === (visible && pending ? 1 : 0) && (hidden ? frames === 0 : timers === 0);
export const boundedFrame = () => paced;
