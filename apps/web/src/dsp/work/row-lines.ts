import { num } from "../props.ts";

export function countProp(value: unknown): number | undefined {
  const count = num(value);
  if (count === undefined || count < 0) return undefined;
  return Math.min(Math.trunc(count), 4_294_967_295);
}

export function rowsCols(value: unknown): number {
  return Math.min(Math.max(countProp(value) ?? 80, 1), 65_535);
}

export function rowLineHasContent(line: string): boolean {
  let esc = 0;
  for (let at = 0; at < line.length; at += 1) {
    const code = line.charCodeAt(at);
    if (code === 0x0d) continue;
    if (code === 0x1b) {
      esc = 1;
      continue;
    }
    if (esc === 0) return true;
    if (esc === 1) {
      if (code === 0x5b) {
        esc = 2;
        continue;
      }
      return true;
    }
    if (esc === 2) {
      if ((code >= 0x30 && code <= 0x39) || code === 0x3b || code === 0x3a) continue;
      if (code >= 0x20 && code <= 0x3f) {
        esc = 3;
        continue;
      }
      if (code >= 0x40 && code <= 0x7e) {
        if (code !== 0x6d) return true;
        esc = 0;
        continue;
      }
      return true;
    }
    return true;
  }
  return false;
}

export function capRowLines(lines: readonly string[]): readonly string[] {
  const shown: string[] = [];
  let blanks = 0;
  for (const line of lines) {
    if (rowLineHasContent(line)) {
      blanks = 0;
    } else {
      if (blanks >= 2) continue;
      blanks += 1;
    }
    shown.push(line);
  }
  return shown;
}
