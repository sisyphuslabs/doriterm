import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { McpSwitch } from "../../apps/host/src/state/mcp-switch.ts";
import { requestControl } from "../../apps/host/src/control.ts";
import { HELLO } from "../../apps/host/src/testing/hc-session.ts";
import { DIAL_TIMEOUT_MS } from "../../apps/host/src/commands/connect.ts";
import { runConnect } from "./support/connect-cli.ts";
import { digitsOn, linkOn, pairInTerminal } from "./support/pair-terminal.ts";
import { type RelayedHost, startRelayedHost, RELAYED_STOP_MS } from "./support/relayed-host.ts";
import { within } from "./support/watch.ts";
import { setUpOnce } from "./support/set-up-once.ts";

const decoder = new TextDecoder();
const mcpLine = (id: number, method: string, params: object = {}): Uint8Array =>
  new TextEncoder().encode(
    `${JSON.stringify({ jsonrpc: "2.0", id, method, params: { _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28" }, ...params } })}\n`,
  );
/** As in connect.test.ts: a refusal ends the process before connect's own dial deadline (#468). */
const REFUSAL_MS = DIAL_TIMEOUT_MS;
const scratch = mkdtempSync(join(tmpdir(), "connect-mcp-"));
let relayed: RelayedHost | undefined;

function host(): RelayedHost {
  if (relayed === undefined) throw new Error("setup failed");
  return relayed;
}

setUpOnce(async () => {
  relayed = await startRelayedHost("relay-connect-mcp");
}, 120_000);

afterAll(async () => {
  await relayed?.stop();
  rmSync(scratch, { recursive: true, force: true });
}, RELAYED_STOP_MS);

describe("doriface-host connect --mcp: the Model Context Protocol to a paired host through the relay", () => {
  test("--mcp is refused while MCP is off (the default), carries MCP over the relay once it is on, and switching it off ends the session", async () => {
    const { relayUrl, hostId, stateDir } = host();
    const state = join(scratch, "mcp-device");
    const pairing = runConnect(state, relayUrl, await host().pairingLink(), "--name", "assistant");
    await pairing.write(HELLO);
    await within(pairing.reader.line(), "hello over the pairing run");
    pairing.end();
    expect(await within(pairing.exited, "the pairing run exiting")).toBe(0);

    // Paired, but MCP is off on the host (the default): the refusal says so instead of asking to pair again.
    const refused = runConnect(state, relayUrl, hostId, "--mcp");
    expect(await within(refused.exited, "the refusal", REFUSAL_MS)).toBe(1);
    expect(await refused.stderr()).toContain("run doriface-host mcp on there");

    new McpSwitch(stateDir).setEnabled(true);
    let run = runConnect(state, relayUrl, hostId, "--mcp");
    await run.write(mcpLine(1, "server/discover"));
    const discovered = JSON.parse(decoder.decode(await within(run.reader.line(), "the discover answer")));
    expect(discovered.result.capabilities).toEqual({
      tools: {},
      resources: { listChanged: true },
      prompts: {},
      extensions: { "io.modelcontextprotocol/events": {} },
    });
    // One tool, and the skill that is its manual.
    await run.write(mcpLine(2, "tools/list"));
    const shown = JSON.parse(decoder.decode(await within(run.reader.line(), "the tools/list answer")));
    expect(shown.result.tools.map((tool: { name: string }) => tool.name)).toEqual(["doriterm"]);
    await run.write(mcpLine(3, "tools/call", { name: "doriterm", arguments: { args: ["ls"] } }));
    const listed = JSON.parse(decoder.decode(await within(run.reader.line(), "the ls answer")));
    expect(listed.result.isError).toBe(false);
    expect(Array.isArray(JSON.parse(listed.result.structuredContent.stdout).terminals)).toBe(true);

    // The mesh answers from the running host itself: this very device is in its list, under the name it paired as.
    await run.write(mcpLine(5, "tools/call", { name: "doriterm", arguments: { args: ["mesh", "status"] } }));
    const mesh = JSON.parse(decoder.decode(await within(run.reader.line(), "the mesh status answer")));
    expect(mesh.result.isError).toBe(false);
    expect(mesh.result.structuredContent.devices.map((device: { name: string }) => device.name)).toContain("assistant");
    expect(mesh.result.structuredContent.joins).toEqual([]);

    // This pairing gave it no more than reading: the refusal says what to run, and pairing again with the link that prints
    // gives it the rest, on the same key.
    await run.write(mcpLine(8, "tools/call", { name: "doriterm", arguments: { args: ["exec", "true"] } }));
    const refusal = JSON.parse(decoder.decode(await within(run.reader.line(), "the refused exec")));
    expect(refusal.result.isError).toBe(true);
    expect(refusal.result.structuredContent.message).toContain("doriface-host pair --mcp act");
    run.end();
    await within(run.exited, "the first session ending");
    const terminal = pairInTerminal(stateDir, relayUrl, "--mcp", "act");
    run = runConnect(state, relayUrl, linkOn(await terminal.shows("Keep this open")), "--mcp");
    await terminal.shows("Digits:");
    terminal.type(await digitsOn(run));
    expect(await within(terminal.exited, "pair ending")).toBe(0);

    // A real terminal finishing reaches the client as an MCP event, on a stream narrowed to its label.
    await run.write(
      mcpLine(6, "events/stream", { name: "terminal.changed", arguments: { labels: { mcp: "relay-test" } } }),
    );
    const active = JSON.parse(decoder.decode(await within(run.reader.line(), "the events/stream confirmation")));
    expect(active.method).toBe("notifications/events/active");
    await run.write(
      mcpLine(7, "tools/call", {
        name: "doriterm",
        arguments: { args: ["run", "--bg", "--no-parent", "--label", "mcp=relay-test", "true"] },
      }),
    );
    // Lines arrive in order: the tool's reply and the terminal's earlier events come first, so read until it finishes.
    type Finished = { params: { data: { type: string; terminal: string } } };
    const nextFinished = async (): Promise<Finished> => {
      const message = JSON.parse(
        decoder.decode(await within(run.reader.line(), "the terminal's finished event", 40_000)),
      );
      const isFinished = message.method === "notifications/events/event" && message.params.data.type === "finished";
      return isFinished ? message : nextFinished();
    };
    expect((await nextFinished()).params.data.terminal).toMatch(/^t\d+$/);

    new McpSwitch(stateDir).setEnabled(false);
    expect(await within(run.exited, "the session ending once MCP is off")).toBe(1);
  });

  test("the command the app gives an assistant pairs it once an owner approves, for MCP only", async () => {
    const { relayUrl, hostId, stateDir } = host();
    const state = join(scratch, "app-assistant");
    new McpSwitch(stateDir).setEnabled(true);
    const opened = Object(await requestControl(stateDir, { op: "pair-open", agent: true }));
    const pairing = runConnect(state, relayUrl, opened.offer.link, "--name", "assistant", "--mcp");
    pairing.end();
    const waiting = Object(await requestControl(stateDir, { op: "mesh-pending" }));
    await requestControl(stateDir, {
      op: "mesh-approve",
      nonce: waiting.nonce,
      approve: true,
      code: await digitsOn(pairing),
    });
    expect(await within(pairing.exited, "the pairing run exiting")).toBe(0);

    const terminal = runConnect(state, relayUrl, hostId);
    await terminal.write(HELLO).catch(() => undefined);
    expect(await within(terminal.exited, "the terminal connection's refusal", REFUSAL_MS)).not.toBe(0);

    const run = runConnect(state, relayUrl, hostId, "--mcp");
    const answered = async (id: number, args: readonly string[]) => {
      await run.write(mcpLine(id, "tools/call", { name: "doriterm", arguments: { args } }));
      return JSON.parse(decoder.decode(await within(run.reader.line(), "the answer"))).result;
    };
    expect((await answered(1, ["ls"])).isError).toBe(false);
    expect((await answered(2, ["exec", "true"])).structuredContent.message).toContain("needs the act scope");
    run.end();
    await within(run.exited, "the session ending");
  });
});
