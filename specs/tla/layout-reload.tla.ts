// packages/protocol/src/layout/sync.ts, LayoutDoc.unsaved and resume, with apps/web/src/roster/docs.ts keeping the answer.
// Two edits wait on one page: the first is out as a compare-and-set, the second is held until it is answered. The first
// is shown once saved (an adoption) or at once: the queue treats both alike. The page can go at any point, its last write
// still on its way, and the next page saves what was left. Another device writes up to twice, or puts the first document
// back. Left out: a second reload, and a write whose answer is lost while the page lives (layout-lost-answer).
type Doc = "base" | "one" | "both" | "other";
type Page = "edits" | "gone" | "reads" | "writes" | "done";
const states: readonly Doc[] = ["base", "one", "both"]; // what the page made in turn, each a version after the last
let version = 0;
let doc: Doc = "base";
let answered = 0; // edits of the first page that the core has answered
let flying = 0; // the write on its way: 0 none, else which edit's
let page: Page = "edits";
let others = 0; // writes of another device
let noted = -1; // the version the note starts at, -1 while there is none
let seenAt = 0;
let overwrote = false; // a resumed write replaced something the other device had made

export const send = () => {
  if (page !== "edits" || flying !== 0 || answered === 2) return;
  flying = answered + 1;
};
const land = (): boolean => {
  const at = flying;
  flying = 0;
  if (version !== at - 1 || doc !== states[at - 1]) return false; // a conflict: the page would read and retry
  version = at;
  doc = at === 1 ? "one" : "both";
  return true;
};
export const landAndAnswer = () => {
  if (page === "edits" && flying !== 0 && land()) answered++;
};
export const leave = () => {
  if (page !== "edits" || others > 0) return;
  if (answered < 2) noted = answered;
  page = "gone";
};
export const landAfterThePageLeft = () => {
  if (page !== "edits" && flying !== 0) land();
};
export const otherDevice = () => {
  if (others === 2 || page === "done") return;
  others++;
  version++;
  doc = "other";
};
export const otherDeviceUndoes = () => {
  if (others === 2 || page === "done" || doc === "base") return;
  others++;
  version++;
  doc = "base";
};
export const read = () => {
  if (page !== "gone") return;
  seenAt = version;
  page = "reads";
};
export const resume = () => {
  if (page !== "reads") return;
  const known = noted !== -1 && seenAt === version && seenAt >= noted && seenAt < 2 && doc === states[seenAt];
  if (seenAt !== version)
    page = "gone"; // the read was overtaken: a conflict reads again
  else page = known ? "writes" : "done";
};
export const save = () => {
  if (page !== "writes") return;
  if (version !== seenAt) {
    page = "gone";
    return;
  }
  if (others > 0) overwrote = true;
  version++;
  doc = "both";
  page = "done";
};

export const neverOverAnotherDevice = () => !overwrote;
export const nothingLostAlone = () => page !== "done" || others > 0 || doc === "both";
