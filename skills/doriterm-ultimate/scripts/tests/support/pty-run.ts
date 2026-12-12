import { runPty } from "../../endpoint/pty/main.ts";

process.exit(await runPty(process.argv.slice(2)));
