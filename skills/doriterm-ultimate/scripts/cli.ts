#!/usr/bin/env bun
// The SDK as a command line and an MCP server: `bun cli.ts --help`, `bun cli.ts mcp` (stdio) or
// `bun cli.ts mcp --http --token-env NAME`. The SDK never listens; this entry does, and only when asked.
import { homedir } from "node:os";
import { connect } from "./sdk.ts";
import { doritermSurface } from "./surface/index.ts";
import { runCli } from "./vendor/surface/cli.ts";

await using dt = connect();
process.exitCode = await runCli(doritermSurface(dt), Bun.argv.slice(2), {
  // Usage lines and hints print the command that runs this file; no doriterm-ultimate binary exists.
  cli: `bun ${import.meta.path.startsWith(homedir()) ? `~${import.meta.path.slice(homedir().length)}` : import.meta.path}`,
});
