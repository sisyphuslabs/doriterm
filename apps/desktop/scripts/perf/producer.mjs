// One render-bench pane's program, the same workload as apps/web/bench/render.bench.ts's `sh` program but in
// JavaScript so it runs under ConPTY as well: says it is ready, then per phase waits for that phase's go file, writes
// the chunk every 100 ms for 60 ticks (phase 3: 600 ticks with no pause), its end line and a done file. It exits once
// the bench removes its folder, whether it got that far or not, so no producer outlives its bench (a killed terminal
// does not always end its program on Windows).
//   bun producer.mjs <dir> <pane>
/* oxlint-disable no-await-in-loop -- the workload is sequential by design: paced writes and polling for go files */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const [dir = ".", pane = "0"] = process.argv.slice(2);
const eol = process.platform === "win32" ? "\r\n" : "\n";
const chunk = readFileSync(join(dir, "chunk"), "utf8").replaceAll("\n", eol);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const write = (text) => new Promise((resolve) => process.stdout.write(text, resolve));
const waitFor = async (file) => {
  while (!existsSync(join(dir, file))) {
    if (!existsSync(dir)) process.exit(0);
    await sleep(50);
  }
};

// In a 9x2 pane a marker wraps onto both rows. A trailing newline scrolls its first half off the screen
// before the probe can read it (#3939). Put each line break before the next write instead.
await write(`bench-ready-${pane}`);
for (const phase of ["1", "2", "3"]) {
  await waitFor(`go${phase}`);
  const ticks = phase === "3" ? 600 : 60;
  for (let tick = 0; tick < ticks; tick += 1) {
    await write(`${eol}${chunk}`);
    if (phase !== "3") await sleep(100);
  }
  await write(`${eol}bench-end-${phase}-${pane}`);
  writeFileSync(join(dir, `done${phase}-${pane}`), "");
}
while (existsSync(dir)) await sleep(500);
