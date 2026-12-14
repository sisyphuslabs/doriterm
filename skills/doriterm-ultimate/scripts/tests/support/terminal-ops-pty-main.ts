import { runPty } from "../../endpoint/pty/main.ts";

// Stands in for endpoint/main.ts, which gains its `pty` word when the lanes are merged.
const [command, ...rest] = process.argv.slice(2);
if (command !== "pty") {
  console.error("usage: terminal-ops-pty-main.ts pty <session> -- <program...>");
  process.exit(64);
}
process.exit(await runPty(rest));
