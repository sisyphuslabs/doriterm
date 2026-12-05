// One render-bench pane's program, the same workload as apps/web/bench/render.bench.ts's `sh` program but in
// JavaScript so it runs under ConPTY as well: says it is ready, then per phase waits for that phase's go file, writes
// the chunk every 100 ms for 60 ticks (phase 3: 600 ticks with no pause), its end line and a done file.
//   bun producer.mjs <dir> <pane>
/* oxlint-disable no-await-in-loop -- the workload is sequential by design: paced writes and polling for go files */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const [dir = ".", pane = "0"] = process.argv.slice(2);
const eol = process.platform === "win32" ? "\r\n" : "\n";
const chunk = readFileSync(join(dir, "chunk"), "utf8").replaceAll("\n", eol);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const write = (text) => new Promise((resolve) => process.stdout.write(text, resolve));

await write(`bench-ready-${pane}${eol}`);
for (const phase of ["1", "2", "3"]) {
  while (!existsSync(join(dir, `go${phase}`))) await sleep(50);
  const ticks = phase === "3" ? 600 : 60;
  for (let tick = 0; tick < ticks; tick += 1) {
    await write(`${chunk}${eol}`);
    if (phase !== "3") await sleep(100);
  }
  await write(`bench-end-${phase}-${pane}${eol}`);
  writeFileSync(join(dir, `done${phase}-${pane}`), "");
}
await sleep(3_600_000);
