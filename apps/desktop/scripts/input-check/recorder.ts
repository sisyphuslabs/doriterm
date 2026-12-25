/** Runs in the terminal under test: writes every byte it is given to the file, and shows nothing of it. */
import { appendFileSync, existsSync, writeFileSync } from "node:fs";

const file = process.argv[2] ?? "";
writeFileSync(file, "");
process.stdin.setRawMode(true);
process.stdin.on("data", (bytes: Buffer) => appendFileSync(file, bytes));
process.stdin.resume();
console.log("recording");
// A program that prints all the time, once a run asks for it.
let ticks = 0;
setInterval(() => {
  if (existsSync(`${file}.talk`)) process.stdout.write(`\rtick ${(ticks += 1)}`);
}, 50);
