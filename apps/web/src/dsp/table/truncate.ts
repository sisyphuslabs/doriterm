import { countChars, plainValue, type SpanRun, spanRuns } from "./runs.ts";

export type Truncate = "end" | "start" | "middle";

export const truncateOf = (value: unknown): Truncate =>
  value === "start" ? "start" : value === "middle" ? "middle" : "end";

const styleHasPath = (style: string | undefined): boolean => style !== undefined && style.split(/\s+/).includes("path");

const looksLikePath = (text: string): boolean => text.includes("/") && !/\s/.test(text);

function shortenPath(path: string, excess: number): string | undefined {
  const parts = path.split("/").filter((part) => part !== "");
  if (parts.length < 2) return undefined;
  const length = countChars(path);
  for (let drop = 1; drop < parts.length; drop += 1) {
    const short = `…/${parts.slice(drop).join("/")}`;
    if (length - countChars(short) >= excess) return short;
  }
  return undefined;
}

function cutRuns(runs: readonly SpanRun[], max: number, mode: Truncate): SpanRun[] {
  const total = runs.reduce((sum, run) => sum + countChars(run.t), 0);
  const keep = Math.max(0, max - 1);
  const head = mode === "end" ? keep : mode === "start" ? 0 : Math.ceil(keep / 2);
  const tail = mode === "end" ? 0 : mode === "start" ? keep : Math.floor(keep / 2);
  const from = total - tail;
  const out: SpanRun[] = [];
  let at = 0;
  let placed = false;
  for (const run of runs) {
    let text = "";
    for (const ch of Array.from(run.t)) {
      const inHead = at < head;
      if (!inHead && !placed) {
        placed = true;
        text += "…";
      }
      if (inHead || at >= from) text += ch;
      at += 1;
    }
    if (text !== "") out.push(run.s === undefined ? { t: text } : { t: text, s: run.s });
  }
  return out;
}

export function truncateRuns(runs: readonly SpanRun[], max: number, mode: Truncate): SpanRun[] {
  const copy = runs.map((run) => (run.s === undefined ? { t: run.t } : { t: run.t, s: run.s }));
  const total = copy.reduce((sum, run) => sum + countChars(run.t), 0);
  if (total <= max) return copy;
  if (max <= 0) return [];
  let work = copy;
  if (mode === "middle") {
    let pathAt = copy.findIndex((run) => styleHasPath(run.s));
    if (pathAt < 0 && copy.every((run) => (run.s ?? "") === "") && looksLikePath(plainValue(copy))) {
      pathAt = 0;
    }
    const run = pathAt < 0 ? undefined : copy[pathAt];
    if (run !== undefined) {
      const short = shortenPath(run.t, total - max);
      if (short !== undefined) {
        work = copy.map((item, index) => {
          if (index !== pathAt) return item;
          return item.s === undefined ? { t: short } : { t: short, s: item.s };
        });
        if (work.reduce((sum, item) => sum + countChars(item.t), 0) <= max) return work;
      }
    }
  }
  return cutRuns(work, max, mode);
}

export function truncateText(text: string, max: number, mode: Truncate): string {
  return truncateRuns([{ t: text }], max, mode)
    .map((run) => run.t)
    .join("");
}

export function truncateValue(value: unknown, max: number, mode: Truncate): unknown {
  if (mode === "end") return value;
  if (typeof value === "string") return truncateText(value, max, mode);
  if (Array.isArray(value)) return truncateRuns(spanRuns(value), max, mode);
  return value;
}
