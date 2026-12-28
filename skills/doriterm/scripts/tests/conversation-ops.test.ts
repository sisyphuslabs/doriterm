import { describe, expect, test } from "bun:test";
import { connect } from "../sdk.ts";
import { toBase64 } from "../src/json.ts";
import { doritermSurface } from "../surface/index.ts";
import { runCli } from "../vendor/surface/cli.ts";
import { mcpHandler } from "../vendor/surface/mcp.ts";
import { fakeCore } from "./support/fake-core.ts";
import { terminalRow } from "./support/hc-shapes.ts";

const HERE = "994b1284-12d1-4b3a-bb6e-861522359880";
const ELSEWHERE = "b053fabc-bb67-40a2-b451-8ac3b586fb98";
const NOW = 1_800_000_000;

const setup = (name = "relay-fix") => {
  const holds = { sessionId: HERE, kind: "interactive", startedAt: (NOW - 60) * 1000 };
  const record = `${NOW}\n01:00\t/h/.claude/sessions/41.json\t${JSON.stringify(holds)}\n`;
  const core = fakeCore({
    terminals: [{ address: "t7", name, pid: 41 }],
    exec: () => ({ stdout: toBase64(record) }),
    answers: {
      "terminal.get": () =>
        terminalRow("t7", { name, pid: 41, status: { app: "claude-code", state: "idle" } }),
    },
  });
  const surface = doritermSurface(connect({ rpc: core.rpc }));
  const cli = async (...argv: readonly string[]) => {
    const said: string[] = [];
    const say = (text: string) => void said.push(text);
    const code = await runCli(surface, ["terminals", ...argv, "--address", "t7"], {
      out: say,
      err: say,
    });
    return { code, said: said.join("\n") };
  };
  const typed = () => core.calls().filter((call) => call.method === "terminal.send").length;
  return { surface, cli, typed };
};

const expecting = (id: string) => [
  "--text",
  "next",
  "--expect",
  JSON.stringify({ conversation: id }),
];

describe("terminals conversation and send, on the command line and over MCP", () => {
  test("the id one prints is the one the other takes", async () => {
    const { cli, typed } = setup();

    const chosen = await cli("conversation");
    expect(JSON.parse(chosen.said)).toEqual({ state: "known", agent: "claude", id: HERE });

    expect((await cli("send", ...expecting(HERE))).code).toBe(0);
    expect(typed()).toBe(1);
  });

  test("another conversation is refused with exit 1, and nothing is typed", async () => {
    const { cli, typed } = setup();

    const refused = await cli("send", ...expecting(ELSEWHERE));

    expect(refused.code).toBe(1);
    expect(refused.said).toContain("nothing was typed");
    expect(typed()).toBe(0);
  });

  test("a terminal a person opened stays refused", async () => {
    const { cli, typed } = setup("opened-1");

    expect((await cli("send", ...expecting(HERE))).said).toContain("error: protected:");
    expect(typed()).toBe(0);
  });

  test("a read-only server reads the conversation and has no send", () => {
    const names = mcpHandler(setup().surface, { readOnly: true }).tools.map((tool) => tool.name);

    expect(names).toContain("terminals_conversation");
    expect(names).not.toContain("terminals_send");
  });
});
