// `bun e2e/long-permission-agent.ts <log> <lines> <whole|part|edit>`: asks for a command of <lines> lines the way Claude Code
// does, drawn anew at each new size, and logs every key it receives to <log>. A question taller than its screen runs off
// the top of it (whole), or is drawn without its top, as Claude Code's own recorded screens of 30 lines are (part);
// `edit` draws the recorded edit of 40 lines instead of a command.
import { appendFileSync, readFileSync } from "node:fs";

const [log, count, taller] = process.argv.slice(2);
if (log === undefined || count === undefined)
  throw new Error("usage: long-permission-agent.ts <log> <lines> <whole|part|edit>");

const ESC = "\u001B";
const report = (fields: string) => process.stdout.write(`${ESC}]7501;${fields}${ESC}\\`);
const width = () => Math.max(20, (process.stdout.columns ?? 80) - 1);
const command = Array.from({ length: Number(count) }, (_, index) => ` │ echo step ${index + 1}`);

const RECORDED = `${import.meta.dir}/../../../packages/protocol/src/testing/claude-screens`;
const recorded = (name: string) => readFileSync(`${RECORDED}/2.1.356-${name}.txt`, "utf8").trimEnd().split("\n");
const small = () => (process.stdout.columns ?? 80) < 100;

function draw(): void {
  const dialog = [
    "─".repeat(width()),
    " Bash command",
    " Create the probe files",
    "",
    "╌".repeat(width()),
    ...command,
    "╌".repeat(width()),
    "",
    " Do you want to proceed?",
    " ❯ 1. Yes",
    "   2. Yes, and don't ask again",
    "   3. No",
    "",
    " tab to amend · esc to cancel",
  ];
  const lines =
    taller === "part"
      ? recorded(small() ? "36x23-bash-30lines-question-first" : "200x120-bash-30lines-no-phone-yet")
      : taller === "edit"
        ? recorded("200x120-edit-40-lines-no-phone-yet").filter((line) => line !== "")
        : ["❯ Create the probe files.", "", ...dialog];
  process.stdout.write(`${ESC}[2J${ESC}[3J${ESC}[H${lines.map((line) => line.slice(0, width())).join("\r\n")}`);
}

report("state=working:app=claude-code");
draw();
report("state=blocked:kind=permission:app=claude-code");
process.stdout.on("resize", draw);
process.stdin.setRawMode(true);
process.stdin.on("data", (chunk) => {
  const key = chunk.toString("utf8");
  appendFileSync(log, `${JSON.stringify(key)}\n`);
  if (!["1", "2", "3", "\r", ESC].includes(key)) return;
  process.stdout.off("resize", draw);
  process.stdout.write(`${ESC}[2J${ESC}[H● Answered\r\n`);
  report("state=working:app=claude-code");
});
