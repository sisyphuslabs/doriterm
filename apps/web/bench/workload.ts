// What every pane's program prints in the benches (render.bench.ts, hidden-document.bench.ts), and when it has printed it.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { type Workload } from "./render-stats.ts";

/** Ten lines of build-log-like output, a few in colour, about 800 bytes: what an agent's terminal streams. */
const CHUNK = Array.from({ length: 10 }, (_, line) => {
  const tag = line % 4 === 0 ? "\u001b[32mINFO\u001b[0m" : line % 4 === 1 ? "\u001b[33mWARN\u001b[0m" : "info";
  return `${tag} compiling packages/module-${line}/src/index.ts ${"=".repeat(24)} ${String(line * 37).padStart(4, "0")}`;
}).join("\n");
/** Every 100 ms for 6 s: 100 lines a second per pane. */
export const WORKLOAD: Workload = { chunk: CHUNK, ticks: 60 };
const TICK_SECONDS = "0.1";
/** The unpaced phase: ten times the paced workload, about 480 KB per pane, printed with no pause. */
export const UNPACED: Workload = { chunk: CHUNK, ticks: 600 };
/** The prompt phase's cap: 2 minutes of the workload, far past what the clicks take; it normally ends at the stop file. */
const PROMPT_TICKS = 1200;

/**
 * Pane `pane`'s program: says it is ready, then for each phase waits for that phase's go file, writes the workload, its
 * end line and a done file, and keeps the terminal open. The paced phases (1, 2 and `prompt`) start one `sleep` per
 * tick (the only process it starts); phase 3 prints the unpaced workload without one. The `prompt` phase writes the
 * same chunks until the bench's stop file (at most `PROMPT_TICKS`), so every Close click lands while the panes write,
 * however long the clicks take on the runner.
 */
export const program = (dir: string, pane: number): string[] => [
  "sh",
  "-c",
  [
    `d='${dir}'; i=${pane}; chunk=$(cat "$d/chunk")`,
    `printf 'bench-ready-%s\\n' "$i"`,
    "for phase in 1 2 prompt 3; do",
    `  while [ ! -e "$d/go$phase" ]; do sleep 0.05; done`,
    `  if [ "$phase" = 3 ]; then ticks=${UNPACED.ticks}; pause=0; else ticks=${WORKLOAD.ticks}; pause=${TICK_SECONDS}; fi`,
    `  [ "$phase" = prompt ] && ticks=${PROMPT_TICKS}`,
    `  n=0; while [ "$n" -lt "$ticks" ] && [ ! -e "$d/stop$phase" ]; do printf '%s\\n' "$chunk"; [ "$pause" = 0 ] || sleep "$pause"; n=$((n+1)); done`,
    `  printf 'bench-end-%s-%s\\n' "$phase" "$i"; : > "$d/done$phase-$i"`,
    "done",
    "exec sleep 3600",
  ].join("\n"),
];

/** Resolves once every pane's program has written its done file for `phase`. */
export async function producersDone(dir: string, panes: number, phase: number | "prompt"): Promise<void> {
  const deadline = Date.now() + 120_000;
  const pending = new Set(Array.from({ length: panes }, (_, pane) => pane));
  while (pending.size > 0) {
    for (const pane of pending) if (existsSync(join(dir, `done${phase}-${pane}`))) pending.delete(pane);
    if (Date.now() > deadline) throw new Error(`${pending.size} panes' programs did not finish phase ${phase}`);
    // oxlint-disable-next-line no-await-in-loop -- the programs are other processes: their files are read again
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}
