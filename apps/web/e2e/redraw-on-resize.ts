// Prints <count> long lines and, at each new size, draws its screen again from the second row on, as omo's TUI does: from
// what its lines wrap to at that width, trusting that the rows above are in the history (#5562). Each size it is given is
// one line in <log>.
import { appendFileSync } from "node:fs";

const count = Number(process.argv[2] ?? "43");
const log = process.argv[3];
const lines = Array.from({ length: count }, (_, n) => `LINE${String(n + 1).padStart(2, "0")} ${"word ".repeat(28)}end`);

process.stdout.on("resize", () => {
  const { columns, rows } = process.stdout;
  if (log !== undefined) appendFileSync(log, `${rows} ${columns}\n`);
  const wrapped = lines.flatMap((line) => line.match(new RegExp(`.{1,${columns}}`, "g")) ?? []);
  const screen = wrapped.slice(1 - rows).map((row) => `\r\u001B[2K${row}`);
  process.stdout.write(`\u001B[?7l\u001B[2;1H${screen.join("\r\n")}\u001B[?7h`);
});
process.stdout.write(lines.join("\r\n"));
// Raw, as a TUI's is: an echoed key would move the rows that it has just drawn.
process.stdin.setRawMode(true);
process.stdin.resume();
