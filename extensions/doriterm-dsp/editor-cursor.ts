export interface LineCol {
  readonly line: number;
  readonly col: number;
}

export interface EditorUiSurface {
  readonly getEditorText?: () => string;
  readonly getEditorCursor?: () => number | LineCol | undefined;
}

export interface FocusedTuiSurface {
  readonly getFocusedComponent?: () => unknown;
}

export interface CursorResolveInput {
  readonly text: string;
  readonly lastText: string;
  readonly lastCursor: number;
  readonly pendingKeys: readonly string[];
  readonly ui: EditorUiSurface;
  readonly tui: FocusedTuiSurface | null;
}

const ESC = "\u001b";
const GRAPHEME = new Intl.Segmenter(undefined, { granularity: "grapheme" });

const clamp = (value: number, min: number, max: number): number => Math.min(Math.max(value, min), max);

function isLineCol(value: unknown): value is LineCol {
  if (typeof value !== "object" || value === null) return false;
  const line: unknown = Reflect.get(value, "line");
  const col: unknown = Reflect.get(value, "col");
  return typeof line === "number" && Number.isFinite(line) && typeof col === "number" && Number.isFinite(col);
}

export function lineColToOffset(lines: readonly string[], cursor: LineCol): number {
  if (lines.length === 0) return 0;
  const targetLine = clamp(Math.trunc(cursor.line), 0, lines.length - 1);
  let offset = 0;
  for (let index = 0; index < targetLine; index += 1) {
    offset += (lines[index]?.length ?? 0) + 1;
  }
  const lineLength = lines[targetLine]?.length ?? 0;
  return offset + clamp(Math.trunc(cursor.col), 0, lineLength);
}

function readFocusedEditorCursor(text: string, tui: FocusedTuiSurface | null): number | null {
  const focused = tui?.getFocusedComponent?.();
  if (typeof focused !== "object" || focused === null) return null;
  const getCursor: unknown = Reflect.get(focused, "getCursor");
  if (typeof getCursor !== "function") return null;
  const rawCursor: unknown = getCursor.call(focused);
  if (!isLineCol(rawCursor)) return null;

  const getLines: unknown = Reflect.get(focused, "getLines");
  if (typeof getLines === "function") {
    const rawLines: unknown = getLines.call(focused);
    if (Array.isArray(rawLines) && rawLines.every((entry): entry is string => typeof entry === "string")) {
      if (rawLines.join("\n") === text) return lineColToOffset(rawLines, rawCursor);
      return null;
    }
  }

  const getText: unknown = Reflect.get(focused, "getText");
  if (typeof getText === "function") {
    const rawText: unknown = getText.call(focused);
    if (typeof rawText === "string" && rawText === text) return lineColToOffset(rawText.split("\n"), rawCursor);
  }
  return null;
}

export function focusedComponent(tui: FocusedTuiSurface | null): unknown {
  return tui?.getFocusedComponent?.();
}

export function readEditorCursor(text: string, ui: EditorUiSurface, tui: FocusedTuiSurface | null): number | null {
  const direct = ui.getEditorCursor?.();
  if (typeof direct === "number" && Number.isFinite(direct)) return clamp(Math.trunc(direct), 0, text.length);
  if (isLineCol(direct)) return lineColToOffset(text.split("\n"), direct);
  return readFocusedEditorCursor(text, tui);
}

export function estimateCursorFromDiff(prev: string, next: string, prevCursor: number): number {
  if (next === "") return 0;
  if (prev === "") return next.length;
  const minLen = Math.min(prev.length, next.length);

  let prefix = 0;
  while (prefix < minLen && prev.charCodeAt(prefix) === next.charCodeAt(prefix)) prefix += 1;

  let suffix = 0;
  while (suffix < minLen && prev.charCodeAt(prev.length - 1 - suffix) === next.charCodeAt(next.length - 1 - suffix)) {
    suffix += 1;
  }

  if (prefix + suffix <= minLen) return next.length - suffix;

  const delta = next.length - prev.length;
  if (delta >= 0) {
    const anchor = clamp(prevCursor, prev.length - suffix, prefix);
    return anchor + delta;
  }
  const removed = -delta;
  return clamp(prevCursor - removed, next.length - suffix, Math.min(prefix, next.length));
}

function stepGraphemeLeft(text: string, cursor: number): number {
  let prev = 0;
  for (const segment of GRAPHEME.segment(text)) {
    if (segment.index >= cursor) break;
    prev = segment.index;
  }
  return prev;
}

function stepGraphemeRight(text: string, cursor: number): number {
  for (const segment of GRAPHEME.segment(text)) {
    if (segment.index >= cursor) return segment.index + segment.segment.length;
  }
  return text.length;
}

function moveVertical(text: string, cursor: number, deltaLine: -1 | 1): number {
  const lines = text.split("\n");
  let offset = 0;
  let line = 0;
  let col = 0;
  for (let index = 0; index < lines.length; index += 1) {
    const len = lines[index]?.length ?? 0;
    if (cursor <= offset + len) {
      line = index;
      col = cursor - offset;
      break;
    }
    offset += len + 1;
  }
  const target = clamp(line + deltaLine, 0, lines.length - 1);
  return lineColToOffset(lines, { line: target, col });
}

function normalizeNavKey(data: string): string {
  const kitty = /^\u001b\[(\d+)(?:;(\d+)(?::(\d+))?)?(?:;[\d:]+)?([uABCDHF~])$/.exec(data);
  if (kitty === null) return data;
  if (kitty[3] === "3") return "";
  const final = kitty[4];
  if (final === "A" || final === "B" || final === "C" || final === "D" || final === "H" || final === "F") {
    return kitty[2] === undefined || kitty[2] === "1" ? `${ESC}[${final}` : "";
  }
  if (final === "u") {
    const code = Number(kitty[1]);
    const ctrl = (Number(kitty[2] ?? 1) - 1) & 4;
    if (ctrl !== 0 && code >= 97 && code <= 122) return String.fromCharCode(code - 96);
  }
  return data;
}

export function applyCursorKey(text: string, cursor: number, data: string): number {
  const at = clamp(cursor, 0, text.length);
  const key = normalizeNavKey(data);
  switch (key) {
    case `${ESC}[D`:
    case `${ESC}OD`:
    case "\u0002":
      return stepGraphemeLeft(text, at);
    case `${ESC}[C`:
    case `${ESC}OC`:
    case "\u0006":
      return stepGraphemeRight(text, at);
    case `${ESC}[A`:
    case `${ESC}OA`:
      return moveVertical(text, at, -1);
    case `${ESC}[B`:
    case `${ESC}OB`:
      return moveVertical(text, at, 1);
    case `${ESC}[H`:
    case `${ESC}OH`:
    case `${ESC}[1~`:
    case "\u0001": {
      const start = text.lastIndexOf("\n", Math.max(0, at - 1));
      return at === 0 || text.charCodeAt(at - 1) === 10 ? at : start + 1;
    }
    case `${ESC}[F`:
    case `${ESC}OF`:
    case `${ESC}[4~`:
    case "\u0005": {
      const end = text.indexOf("\n", at);
      return end < 0 ? text.length : end;
    }
    default:
      return at;
  }
}

export function resolveEditorCursor(input: CursorResolveInput): number {
  const exact = readEditorCursor(input.text, input.ui, input.tui);
  if (exact !== null) return exact;
  let tracked = clamp(input.lastCursor, 0, input.lastText.length);
  for (const key of input.pendingKeys) tracked = applyCursorKey(input.lastText, tracked, key);
  if (input.text !== input.lastText) return estimateCursorFromDiff(input.lastText, input.text, tracked);
  return tracked;
}
