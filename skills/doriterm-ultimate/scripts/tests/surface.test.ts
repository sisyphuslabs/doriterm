import { describe, expect, test } from "bun:test";
import { homedir } from "node:os";
import { join } from "node:path";
import { connect } from "../sdk.ts";
import { doritermSurface } from "../surface/index.ts";
import { runCli } from "../vendor/surface/cli.ts";
import { mcpHandler, type Connection } from "../vendor/surface/mcp.ts";
import { fakeCore, space, tab } from "./support/fake-core.ts";

const TERMINALS = [
  { address: "t1", name: "opened-1" },
  { address: "t3", name: "agent" },
];
const SPACES = [space("sp1", "Home", [tab("tb1", "mine", "t1"), tab("tb3", "agent", "t3")])];

const setup = () => {
  const core = fakeCore({ terminals: TERMINALS, spaces: SPACES });
  return { core, surface: doritermSurface(connect({ rpc: core.rpc })) };
};

const legacy = (): Connection => ({ legacy: "2025-11-25" });
const call = (name: string, args: Record<string, unknown>) => ({
  jsonrpc: "2.0",
  id: 1,
  method: "tools/call",
  params: { name, arguments: args },
});

describe("the SDK as MCP tools", () => {
  test("hc methods become tools; streams and core lifecycle stay out", () => {
    const names = mcpHandler(setup().surface).tools.map((tool) => tool.name);
    expect(names).toEqual(
      expect.arrayContaining([
        "machines_list",
        "machines_exec",
        "workspace_move",
        "workspace_undo",
        "mesh_status",
        "hc_terminal_list",
        "hc_terminal_send",
        "hc_file_read",
        "hc_doc_get",
      ]),
    );
    for (const absent of [
      "hc_server_stop",
      "hc_server_restart",
      "hc_terminal_attach",
      "hc_events_subscribe",
      "hc_hello",
    ]) {
      expect(names).not.toContain(absent);
    }
  });

  test("an hc tool's input schema is the method's params, with the components it reaches", () => {
    const tools = mcpHandler(setup().surface).tools;
    const read = tools.find((tool) => tool.name === "hc_file_read");
    expect(read?.inputSchema).toMatchObject({ type: "object", required: ["path"] });
    expect(read?.annotations).toMatchObject({ readOnlyHint: true, openWorldHint: true });
    const run = tools.find((tool) => tool.name === "hc_terminal_run");
    expect(Object.keys(Object(run?.inputSchema["$defs"]))).toContain("Display");
  });

  test("the person's terminal is refused through MCP and the core never sees the kill", async () => {
    const { core, surface } = setup();
    const reply = await mcpHandler(surface).handle(
      call("hc_terminal_kill", { terminal: "t1" }),
      legacy(),
    );
    expect(reply?.["result"]).toMatchObject({ isError: true });
    expect(JSON.stringify(reply)).toContain("protected");
    expect(core.calls().map((each) => each.method)).not.toContain("terminal.kill");
  });

  test("a workspace change with dryRun returns its plan and writes nothing", async () => {
    const { core, surface } = setup();
    const reply = await mcpHandler(surface).handle(
      call("workspace_move", { tabs: ["tb3"], space: "agent-dori", create: true, dryRun: true }),
      legacy(),
    );
    expect(reply?.["result"]).toMatchObject({
      isError: false,
      structuredContent: { written: false },
    });
    expect(core.calls().map((each) => each.method)).not.toContain("doc.set");
  });

  test("read-only serving leaves out every tool that changes something", () => {
    const names = mcpHandler(setup().surface, { readOnly: true }).tools.map((tool) => tool.name);
    expect(names).toContain("hc_terminal_read");
    expect(names).toContain("machines_stats");
    expect(names).not.toContain("hc_terminal_kill");
    expect(names).not.toContain("machines_shell");
    expect(names).not.toContain("workspace_move");
  });
});

const cli = async (argv: readonly string[]) => {
  const out: string[] = [];
  const err: string[] = [];
  const { core, surface } = setup();
  const code = await runCli(surface, argv, {
    cli: "dt",
    out: (text) => out.push(text),
    err: (text) => err.push(text),
  });
  return { core, code, out: out.join("\n"), err: err.join("\n") };
};

describe("the SDK as a command line", () => {
  test("commands are kebab-case like their flags, and help lists them that way", async () => {
    const done = await cli(["workspace", "ensure-space", "--name", "agent-dori", "--dry-run"]);
    expect(done.err).toBe("");
    expect(done.code).toBe(0);
    expect(JSON.parse(done.out)).toMatchObject({ written: false });
    expect(done.core.calls().map((each) => each.method)).not.toContain("doc.set");
    const help = await cli(["workspace", "--help"]);
    expect(help.out).toContain("workspace ensure-space");
    expect(help.out).not.toContain("ensureSpace");
    const op = await cli(["workspace", "ensure-space", "--help"]);
    expect(op.out).toContain("dt workspace ensure-space: ");
    expect(op.out).toContain("mcp tool: workspace_ensureSpace");
  });

  test("a camelCase command is refused with a hint naming its kebab-case form", async () => {
    const done = await cli(["workspace", "ensureSpace", "--name", "agent-dori", "--dry-run"]);
    expect(done.code).toBe(2);
    expect(done.err).toBe(
      "error: usage: unknown command workspace ensureSpace\nhint: run dt workspace ensure-space --help",
    );
  });

  test("the usage hint names the entry that runs, with no double space", async () => {
    const entry = join(import.meta.dir, "..", "cli.ts");
    const run = Bun.spawn([process.execPath, entry, "nosuch"], { stdout: "pipe", stderr: "pipe" });
    const [err, code] = await Promise.all([new Response(run.stderr).text(), run.exited]);
    expect(code).toBe(2);
    expect(err).toBe(
      `error: usage: unknown command nosuch\nhint: run bun ${entry.replace(homedir(), "~")} --help\n`,
    );
  });

  test("hc terminal list prints the core's reply as JSON", async () => {
    const out: string[] = [];
    const code = await runCli(setup().surface, ["hc", "terminal", "list"], {
      out: (text) => out.push(text),
      err: (text) => out.push(text),
    });
    expect(code).toBe(0);
    expect(out.join("\n")).toContain('"agent"');
  });

  test("a refusal is reported with its kind and a non-zero exit", async () => {
    const err: string[] = [];
    const code = await runCli(setup().surface, ["hc", "terminal", "kill", "--terminal", "t1"], {
      out: () => undefined,
      err: (text) => err.push(text),
    });
    expect(code).toBe(1);
    expect(err.join("\n")).toContain("error: protected:");
  });
});
