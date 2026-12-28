// dt.workspace.show in skills/doriterm/scripts/src/workspace.ts, through commit() in src/commit.ts: two sessions show
// one terminal in two spaces while the app may give it a tab of its own in Home.
// Left out: moves and hides, and commit's limit on attempts.
type Id = "a" | "b";

let version = 0;
let tabs = { a: 0, b: 0, home: 0 };
let phase = { a: "new", b: "new" };
let seenVersion = { a: 0, b: 0 };
let seenShown = { a: false, b: false };

const shown = () => tabs.a + tabs.b + tabs.home;

// snapshot(): the document and its version, read together.
export function read(id: Id) {
  if (phase[id] !== "new") return;
  seenVersion[id] = version;
  seenShown[id] = shown() > 0;
  phase[id] = "read";
}

// The plan refuses a terminal any space shows; writeDoc() is refused at an old version, and commit reads again.
export function write(id: Id) {
  if (phase[id] !== "read") return;
  if (seenShown[id]) {
    phase[id] = "done";
    return;
  }
  if (seenVersion[id] !== version) {
    phase[id] = "new";
    return;
  }
  tabs[id]++;
  version++;
  phase[id] = "done";
}

// The app adopts a terminal no tab shows.
export function adopt() {
  if (shown() > 0) return;
  tabs.home++;
  version++;
}

export const shownOnce = () => shown() <= 1;
