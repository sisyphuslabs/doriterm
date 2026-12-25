/** How the computer itself is doing: a runner that starves is lost without a word, and its log then says why. */
import { spawnSync } from "node:child_process";
import { freemem, loadavg, totalmem } from "node:os";
import { WINDOWS } from "../perf/app-session.ts";

const said = (command: string, ...args: string[]): string =>
  spawnSync(command, args, { encoding: "utf8" }).stdout ?? "";
const gb = (bytes: number): string => (bytes / 2 ** 30).toFixed(1);

export function machine(): string {
  // macOS keeps nearly all memory in use, so what is free says little there; its own word is the share it could free.
  const spare =
    process.platform === "darwin"
      ? `, ${/percentage: (\d+%)/.exec(said("memory_pressure", "-Q"))?.[1] ?? "?"} to be had`
      : "";
  const rows = WINDOWS ? [] : said("ps", "-axo", "rss=,comm=").trim().split("\n");
  const largest = rows
    .map((row) => /^\s*(\d+)\s+(.*)$/.exec(row))
    .map((found) => ({ kb: Number(found?.[1] ?? 0), name: found?.[2]?.split("/").at(-1) ?? "" }))
    .toSorted((a, b) => b.kb - a.kb)
    .slice(0, 3)
    .map(({ kb, name }) => `${name} ${gb(kb * 1024)}`);
  const load = loadavg().map((each) => each.toFixed(1));
  return `machine: ${gb(freemem())} of ${gb(totalmem())} GB free${spare}; load ${load.join(" ")}; ${rows.length} processes, largest ${largest.join(", ")}`;
}
