import { quote } from "./remote.ts";

const NEWLINE = "\r\n";

// A spawned command prints its own random marker line first. While a read still shows that
// line, the read holds all of the output; once the history has rolled past it, the start is gone.
export const markedLine = (command: string) => {
  const mark = `--- herdr-bunshin ${Bun.randomUUIDv7()} ---`;
  return { mark, line: `printf '%s\\n' ${quote(mark)}; eval ${quote(command)}` };
};

// A finished command's last line ends with a newline; a running command's last line is shown as
// it stands, so text printed later continues it.
const tidy = (screen: string, closed: boolean): string => {
  const kept = screen.replace(/[ \t]+$/gm, "").replace(/\n+$/, "");
  return kept === "" ? "" : `${kept}${closed ? "\n" : ""}`.replaceAll("\n", NEWLINE);
};

export type Window = { readonly text: string; readonly whole: boolean };

/** The output a read shows, after the first line that is exactly the command's marker. */
export const windowOf = (screen: string, mark: string | undefined, closed: boolean): Window => {
  const text = tidy(screen, closed);
  if (mark === undefined) return { text, whole: false };
  const lines = text.split(NEWLINE);
  const at = lines.indexOf(mark);
  return at < 0 ? { text, whole: false } : { text: lines.slice(at + 1).join(NEWLINE), whole: true };
};

/**
 * What `now` adds to `before`. When the history rolled between two reads, `now` starts somewhere
 * inside `before`: the earliest line start whose remainder `now` begins with is the overlap.
 */
export const freshOf = (
  before: string,
  now: string,
): { readonly fresh: string; readonly gap: boolean } => {
  if (now.startsWith(before)) return { fresh: now.slice(before.length), gap: false };
  const head = now.slice(0, now.indexOf(NEWLINE) + NEWLINE.length);
  for (let start = 0; start < before.length;) {
    if (head !== "" && before.startsWith(head, start) && now.startsWith(before.slice(start))) {
      return { fresh: now.slice(before.length - start), gap: false };
    }
    const next = before.indexOf(NEWLINE, start);
    if (next < 0) break;
    start = next + NEWLINE.length;
  }
  return { fresh: now, gap: before !== "" };
};

/** Where one reader of a command's output stands: what it has seen, how far, how much it missed. */
export type Cursor = { delivered: string; position: number; omitted: number };

export const cursorAt = (delivered = "", position = 0): Cursor => ({
  delivered,
  position,
  omitted: 0,
});

// A screen is its settled lines (up to the last line break) and the open line after them.
const split = (text: string): readonly [string, string] => {
  const cut = text.lastIndexOf(NEWLINE) + NEWLINE.length;
  return [text.slice(0, cut), text.slice(cut)];
};

// How the byte stream moves a line from `before` to `now`: it grew, or was rewritten in place.
const continued = (before: string, now: string): string =>
  now.startsWith(before) ? now.slice(before.length) : `\r${now}`;

// The screen drops trailing blank lines, so an open line erased to nothing shows its settled
// line standing open: what was settled, read back with its line break and nothing after it.
const erasedOpenLine = (wasSettled: string, shown: string): boolean => {
  if (wasSettled === "" || shown.endsWith(NEWLINE)) return false;
  const { fresh, gap } = freshOf(wasSettled, `${shown}${NEWLINE}`);
  return !gap && fresh === "";
};

/**
 * Moves a cursor to `shown` and returns what the byte stream added since the cursor's last read:
 * settled lines once, and the open line as it grew or "\r" plus its rewrite. A window that no
 * longer reaches the start and does not overlap what the cursor saw counts one omitted byte, a
 * lower bound.
 */
export const advance = (cursor: Cursor, shown: string, whole: boolean): string => {
  // A blank screen without the start marker (not printed yet, or cleared) tells nothing.
  if (shown === "" && !whole) return "";
  const [wasSettled, wasOpen] = split(cursor.delivered);
  const screen = erasedOpenLine(wasSettled, shown) ? `${shown}${NEWLINE}` : shown;
  const [settled, open] = split(screen);
  const { fresh, gap } = freshOf(wasSettled, settled);
  let out = "";
  let line = gap ? "" : wasOpen;
  if (fresh !== "") {
    const end = fresh.indexOf(NEWLINE);
    out += continued(line, fresh.slice(0, end)) + fresh.slice(end);
    line = "";
  }
  if (open !== line) out += continued(line, open);
  const cut = !whole && (gap || (cursor.position === 0 && screen !== ""));
  cursor.delivered = screen;
  cursor.omitted += cut ? 1 : 0;
  cursor.position += Buffer.byteLength(out) + (cut ? 1 : 0);
  return out;
};
