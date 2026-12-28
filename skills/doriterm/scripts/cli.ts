#!/usr/bin/env bun
// The SDK as a command line and an MCP server: `bun cli.ts --help`, `bun cli.ts mcp` (stdio) or
// `bun cli.ts mcp --http --token-env NAME`. The SDK never listens; this entry does, and only when asked.
import { homedir } from "node:os";
import { connect } from "./sdk.ts";
import { guideArgv, guideShown } from "./surface/guide-ops.ts";
import { doritermSurface } from "./surface/index.ts";
import { runCli } from "./vendor/surface/cli.ts";

await using dt = connect();
const argv = guideArgv(Bun.argv.slice(2));
process.exitCode = await runCli(doritermSurface(dt), argv, {
  out: (text) => {
    const shown = guideShown(argv, text);
    process.stdout.write(shown.endsWith("\n") ? shown : `${shown}\n`);
  },
  // Usage lines and hints print the command that runs this file; no binary by this skill's name exists.
  cli: `bun ${import.meta.path.startsWith(homedir()) ? `~${import.meta.path.slice(homedir().length)}` : import.meta.path}`,
});
