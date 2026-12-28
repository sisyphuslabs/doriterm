// frame() with a cursor in skills/doriterm/scripts/endpoint/pty/session.ts: a reader follows output of two characters
// of two bytes each, while the PTY hands the bytes over one at a time. The program may go quiet at any point, and its
// output may close. Left out: what the head and tail buffer drops, and more than one reader.
type State = "running" | "quiet" | "closed";

let total = 0;
let state: State = "running";
let cursor = 0;
let cutWhileRunning = false;

export function arrives() {
  if (total === 4 || state === "closed") return;
  total++;
  state = "running";
}

export function goesQuiet() {
  if (state === "running") state = "quiet";
}

export function closes() {
  state = "closed";
}

// wholeCharacters: a half character is held back while more may come, but never behind the reader's cursor.
export function read() {
  const half = total % 2 === 1;
  const end = half && state === "running" ? Math.max(total - 1, cursor) : total;
  if (end === cursor) return;
  if (end % 2 === 1 && state === "running") cutWhileRunning = true;
  cursor = end;
}

export const theCursorIsInWhatCame = () => cursor <= total;
export const noCharacterIsCutWhileTheProgramWrites = () => !cutWhileRunning;
