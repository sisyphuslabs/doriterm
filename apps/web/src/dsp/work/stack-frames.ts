import { object, str } from "../props.ts";
import { countProp } from "./row-lines.ts";

export type StackVariant = "frames" | "split" | "mono";

export interface StackError {
  readonly type: string;
  readonly message: string;
}

export interface StackExcerpt {
  readonly start: number;
  readonly lines: readonly string[];
  readonly mark: number | undefined;
}

export interface StackFrame {
  readonly fn: string;
  readonly file: string;
  readonly line: number | undefined;
  readonly col: number | undefined;
  readonly app: boolean;
  readonly code: StackExcerpt | undefined;
}

export type FrameGroup =
  | { readonly kind: "frame"; readonly index: number }
  | { readonly kind: "fold"; readonly start: number; readonly end: number };

export interface FramePathParts {
  readonly dir: string;
  readonly name: string;
}

export interface ExcerptRow {
  readonly number: number;
  readonly text: string;
  readonly error: boolean;
}

export const STACK_COPY_LABEL = "Copy trace";

export const NO_SOURCE_TEXT = "No source for this frame";

export function stackVariant(value: unknown): StackVariant {
  return value === "split" ? "split" : value === "mono" ? "mono" : "frames";
}

export function parseStackError(value: unknown): StackError {
  const raw = object(value);
  return { type: str(raw?.["type"]) ?? "", message: str(raw?.["message"]) ?? "" };
}

function parseExcerpt(value: unknown, frameLine: number | undefined): StackExcerpt | undefined {
  const raw = object(value);
  if (raw === undefined) return undefined;
  const start = Math.max(countProp(raw["start"]) ?? 1, 1);
  const lines = Array.isArray(raw["lines"]) ? raw["lines"].map((line) => (typeof line === "string" ? line : "")) : [];
  if (lines.length === 0) return undefined;
  const mark = countProp(raw["line"]) ?? frameLine;
  return { start, lines, mark };
}

export function parseStackFrames(value: unknown): readonly StackFrame[] {
  if (!Array.isArray(value)) return [];
  const frames: StackFrame[] = [];
  for (const rawFrame of value) {
    const raw = object(rawFrame);
    if (raw === undefined) continue;
    const line = countProp(raw["line"]);
    frames.push({
      fn: str(raw["fn"]) ?? "",
      file: str(raw["file"]) ?? "",
      line,
      col: countProp(raw["col"]),
      app: raw["app"] !== false,
      code: parseExcerpt(raw["code"], line),
    });
  }
  return frames;
}

export function traceHeadline(error: StackError): string {
  if (error.type !== "" && error.message !== "") return `${error.type}: ${error.message}`;
  return error.type === "" ? error.message : error.type;
}

export function splitFramePath(file: string): FramePathParts {
  const slash = file.lastIndexOf("/");
  if (slash < 0) return { dir: "", name: file };
  const dir = file.slice(0, slash);
  return { dir: dir === "" ? "" : `${dir}/`, name: file.slice(slash + 1) };
}

export function framePosition(frame: StackFrame, withCol: boolean): string {
  if (frame.line === undefined) return "";
  if (withCol && frame.col !== undefined) return `:${frame.line}:${frame.col}`;
  return `:${frame.line}`;
}

export function frameLocation(frame: StackFrame): string {
  return `${frame.file}${framePosition(frame, true)}`;
}

export function frameListAt(frame: StackFrame): string {
  const { name } = splitFramePath(frame.file);
  return frame.line === undefined ? name : `${name}:${frame.line}`;
}

export function frameAtLine(frame: StackFrame): string {
  const location = frameLocation(frame);
  return frame.fn === "" ? `at ${location}` : `at ${frame.fn} (${location})`;
}

export function traceText(error: StackError, frames: readonly StackFrame[]): string {
  let out = traceHeadline(error);
  for (const frame of frames) {
    if (out !== "") out += "\n";
    out += `    ${frameAtLine(frame)}`;
  }
  return out;
}

export function firstAppFrame(frames: readonly StackFrame[]): number {
  const index = frames.findIndex((frame) => frame.app);
  return index < 0 ? 0 : index;
}

export function selectedIndex(
  prop: number | undefined,
  asked: number | undefined,
  frames: readonly StackFrame[],
): number {
  const fallback = firstAppFrame(frames);
  if (frames.length === 0) return 0;
  const candidate = asked ?? prop ?? fallback;
  return Number.isInteger(candidate) && candidate >= 0 && candidate < frames.length ? candidate : fallback;
}

export function libraryRunStart(frames: readonly StackFrame[], index: number): number | undefined {
  if (index < 0 || index >= frames.length) return undefined;
  if (frames[index]?.app !== false) return undefined;
  let start = index;
  while (start > 0 && frames[start - 1]?.app === false) start -= 1;
  return start;
}

export function frameGroups(frames: readonly StackFrame[]): readonly FrameGroup[] {
  const groups: FrameGroup[] = [];
  let at = 0;
  while (at < frames.length) {
    const frame = frames[at];
    if (frame === undefined) break;
    if (frame.app) {
      groups.push({ kind: "frame", index: at });
      at += 1;
      continue;
    }
    const start = at;
    at += 1;
    while (at < frames.length && frames[at]?.app === false) at += 1;
    groups.push({ kind: "fold", start, end: at });
  }
  return groups;
}

export function excerptLines(excerpt: StackExcerpt): readonly ExcerptRow[] {
  return excerpt.lines.map((text, index) => {
    const number = excerpt.start + index;
    return { number, text, error: excerpt.mark !== undefined && excerpt.mark === number };
  });
}

export function excerptGutterWidth(excerpt: StackExcerpt): number {
  return Math.max(1, String(excerpt.start + excerpt.lines.length - 1).length);
}
