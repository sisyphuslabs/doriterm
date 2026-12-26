export interface AnsiStyle {
  readonly fg?: string | undefined;
  readonly bg?: string | undefined;
  readonly bold?: boolean;
  readonly dim?: boolean;
  readonly italic?: boolean;
  readonly underline?: boolean;
}

export interface AnsiRun {
  readonly text: string;
  readonly style: AnsiStyle;
}

const ESC = "\u001b";
const PALETTE = [
  "#3b4252",
  "#e06c75",
  "#98c379",
  "#e5c07b",
  "#61afef",
  "#c678dd",
  "#56b6c2",
  "#abb2bf",
  "#5c6370",
  "#ff7b86",
  "#b5e890",
  "#f0d18a",
  "#7ec0ff",
  "#d891ef",
  "#6fd0dc",
  "#ffffff",
];

const cubeStep = (value: number): number => (value === 0 ? 0 : 55 + value * 40);

function color256(index: number): string | undefined {
  if (index < 0 || index > 255) return undefined;
  if (index < 16) return PALETTE[index];
  if (index >= 232) {
    const level = 8 + (index - 232) * 10;
    return `rgb(${level},${level},${level})`;
  }
  const cube = index - 16;
  return `rgb(${cubeStep(Math.floor(cube / 36))},${cubeStep(Math.floor(cube / 6) % 6)},${cubeStep(cube % 6)})`;
}

/** Applies one SGR parameter list to a style: the sequence between `ESC [` and `m`. */
function applySgr(style: AnsiStyle, parameters: readonly number[]): AnsiStyle {
  let next: AnsiStyle = style;
  for (let at = 0; at < parameters.length; at += 1) {
    const code = parameters[at] ?? 0;
    if (code === 0) next = {};
    else if (code === 1) next = { ...next, bold: true };
    else if (code === 2) next = { ...next, dim: true };
    else if (code === 3) next = { ...next, italic: true };
    else if (code === 4) next = { ...next, underline: true };
    else if (code === 22) next = { ...next, bold: false, dim: false };
    else if (code === 23) next = { ...next, italic: false };
    else if (code === 24) next = { ...next, underline: false };
    else if (code >= 30 && code <= 37) next = { ...next, fg: PALETTE[code - 30] };
    else if (code >= 90 && code <= 97) next = { ...next, fg: PALETTE[code - 82] };
    else if (code >= 40 && code <= 47) next = { ...next, bg: PALETTE[code - 40] };
    else if (code >= 100 && code <= 107) next = { ...next, bg: PALETTE[code - 92] };
    else if (code === 39) next = { ...next, fg: undefined };
    else if (code === 49) next = { ...next, bg: undefined };
    else if (code === 38 || code === 48) {
      const key = code === 38 ? "fg" : "bg";
      if (parameters[at + 1] === 5) {
        next = { ...next, [key]: color256(parameters[at + 2] ?? -1) };
        at += 2;
      } else if (parameters[at + 1] === 2) {
        next = {
          ...next,
          [key]: `rgb(${parameters[at + 2] ?? 0},${parameters[at + 3] ?? 0},${parameters[at + 4] ?? 0})`,
        };
        at += 4;
      }
    }
  }
  return next;
}

/** Splits text with SGR colors into runs of one style each; any other escape sequence is dropped. */
export function parseAnsi(text: string): AnsiRun[] {
  const runs: AnsiRun[] = [];
  let style: AnsiStyle = {};
  let at = 0;
  const push = (to: number): void => {
    if (to > at) runs.push({ text: text.slice(at, to), style });
  };
  for (let found = text.indexOf(ESC, at); found >= 0; found = text.indexOf(ESC, at)) {
    push(found);
    const sequence = /^\[([0-9;:]*)([\u0040-\u007e])/.exec(text.slice(found + 1, found + 40));
    if (sequence === null) {
      at = found + 1;
      continue;
    }
    if (sequence[2] === "m") {
      const parameters = (sequence[1] ?? "").split(/[;:]/).map((part) => (part === "" ? 0 : Number(part)));
      style = applySgr(style, parameters);
    }
    at = found + 1 + sequence[0].length;
  }
  push(text.length);
  return runs;
}
