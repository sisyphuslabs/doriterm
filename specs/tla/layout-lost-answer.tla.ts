// packages/protocol/src/layout/sync.ts, LayoutDoc.edit made again after its write's answer was lost.
// One edit, sent as a compare-and-set at version 0. The connection closes before the answer; the write may have landed,
// may land later, or never. Another device writes up to twice, on top of whatever the document holds. Left out: a second
// lost answer, the document read as unreadable, and the retry limit on conflicts.
type Doc = "base" | "sent" | "other";
type Page = "none" | "waiting" | "rereads" | "decides" | "writes" | "saved" | "told";
let version = 0;
let doc: Doc = "base";
let ours = 0; // how many times the document holds our change
let flying = false; // the first write is still on its way to the core
let page: Page = "none";
let open = false; // the first write's fate is not known
let seenAt = 0;
let seen: Doc = "base";

export const ask = () => {
  if (page !== "none") return;
  page = "waiting";
  flying = true;
};
export const firstLands = () => {
  if (!flying) return;
  flying = false;
  if (version !== 0) return; // a conflict, whose answer is lost too once the page stopped waiting
  version = 1;
  doc = "sent";
  ours++;
};
export const answered = () => {
  if (page === "waiting" && !flying && ours === 1) page = "saved";
};
export const answerLost = () => {
  if (page !== "waiting") return;
  page = "rereads";
  open = true;
};
export const otherDevice = () => {
  if (version > 1) return;
  version++;
  doc = "other";
};
export const reread = () => {
  if (page !== "rereads") return;
  seenAt = version;
  seen = doc;
  page = "decides";
};
// written(): version 1 is the only one our write can have made, so its value says whose it is; past it nothing does.
export const decide = () => {
  if (page !== "decides") return;
  if (open && seenAt === 1 && seen === "sent") page = "saved";
  else if (open && seenAt > 1) page = "told";
  else {
    if (seenAt > 0) open = false;
    page = "writes";
  }
};
// The edit made again, as a compare-and-set at the version just read. A conflict reads and decides again.
export const secondLands = () => {
  if (page !== "writes") return;
  if (version !== seenAt) {
    page = "rereads";
    return;
  }
  doc = seenAt === 0 ? "sent" : "other";
  version++;
  ours++;
  page = "saved";
};

export const appliedOnce = () => ours <= 1;
export const savedIsThere = () => page !== "saved" || ours === 1;
export const toldOnlyWhenHidden = () => page !== "told" || version > 1;
