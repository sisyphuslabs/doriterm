import { expect, test } from "bun:test";
import type { RunHcCli } from "../mcp/hc-cli.ts";
import { serveMcpLines } from "../mcp/serve.ts";
import type { PushLink } from "../push/push-stream.ts";
import type { AuditRecord } from "./audit-tap.ts";
import { mcpAudit } from "./mcp-audit.ts";
import { SCOPES } from "../state/scopes.ts";

const META = { "io.modelcontextprotocol/protocolVersion": "2026-07-28" };
const SECRET = "mcp-canary-41c2";

test("an MCP tool call leaves one record with its first words, never its stdin, output or secrets (#2509)", async () => {
  const records: AuditRecord[] = [];
  const recorded = Promise.withResolvers<void>();
  let onData: ((bytes: Uint8Array) => unknown) | undefined;
  const link: PushLink = {
    send: () => undefined,
    onData: (handler) => void (onData = handler),
    onClose: () => undefined,
    close: () => undefined,
  };
  const runHc: RunHcCli = () =>
    Promise.resolve({
      exitCode: 2,
      stdout: `out ${SECRET}`,
      stderr: `err ${SECRET}`,
      truncated: false,
      timedOut: false,
    });
  const audit = mcpAudit({
    caller: { kind: "device", id: "3FA94C0E" },
    via: "mcp",
    sink: {
      append: (record) => {
        records.push(record);
        recorded.resolve();
      },
    },
  });
  serveMcpLines(link, { hostVersion: "1", scopes: () => SCOPES, runHc, audit });
  const args = ["exec", `curl -H 'Authorization: Bearer ${SECRET}' https://example.invalid`];
  const line = {
    jsonrpc: "2.0",
    id: 7,
    method: "tools/call",
    params: { name: "doriterm", arguments: { args, stdin: SECRET }, _meta: META },
  };
  onData?.(new TextEncoder().encode(`${JSON.stringify(line)}\n`));
  await recorded.promise;
  expect(records).toHaveLength(1);
  expect(records[0]).toMatchObject({
    caller: { kind: "device", id: "3FA94C0E" },
    via: "mcp",
    op: "mcp",
    argc: 2,
    result: "error",
    exit: 2,
  });
  expect(records[0]?.argv?.[0]).toBe("exec");
  expect(JSON.stringify(records)).not.toContain(SECRET);
});
