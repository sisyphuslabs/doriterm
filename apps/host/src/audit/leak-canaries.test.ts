import { afterEach, expect, test } from "bun:test";
import type { RunHcCli } from "../mcp/hc-cli.ts";
import { serveMcpLines } from "../mcp/serve.ts";
import type { PushLink } from "../push/push-stream.ts";
import { auditLogFor, memberSession } from "../testing/audit-harness.ts";
import { mcpAudit } from "./mcp-audit.ts";
import { SCOPES } from "../state/scopes.ts";

const META = { "io.modelcontextprotocol/protocolVersion": "2026-07-28" };
const disposals: (() => void)[] = [];
afterEach(() => {
  for (const dispose of disposals.splice(0)) dispose();
});
const audited = (count: number) => {
  const audit = auditLogFor(count);
  disposals.push(audit.dispose);
  return audit;
};
const expectNoCanary = (text: string, canaries: readonly string[]): void => {
  expect(text.length).toBeGreaterThan(0);
  for (const canary of canaries) expect(text).not.toContain(canary);
};

const runHc: RunHcCli = () =>
  Promise.resolve({ exitCode: 0, stdout: "", stderr: "", truncated: false, timedOut: false });

/** Runs each MCP tool call through serveMcpLines and resolves once every one of them left its record. */
async function mcpCalls(audit: ReturnType<typeof auditLogFor>, calls: readonly (readonly string[])[]): Promise<void> {
  let onData: ((bytes: Uint8Array) => unknown) | undefined;
  const link: PushLink = {
    send: () => undefined,
    onData: (handler) => void (onData = handler),
    onClose: () => undefined,
    close: () => undefined,
  };
  const record = mcpAudit({ caller: { kind: "device", id: "3FA94C0E" }, via: "mcp", sink: audit.sink });
  serveMcpLines(link, { hostVersion: "1", scopes: () => SCOPES, runHc, audit: record });
  calls.forEach((args, index) => {
    const line = {
      jsonrpc: "2.0",
      id: index + 1,
      method: "tools/call",
      params: { name: "doriterm", arguments: { args }, _meta: META },
    };
    onData?.(new TextEncoder().encode(`${JSON.stringify(line)}\n`));
  });
  await audit.written;
}

test("P1: text, keys and put data an MCP session sends into a terminal never reach the audit log (#4031)", async () => {
  const canaries = ["canary-sent-text-p1", "canary-keys-p1", "canary-put-p1", "canary-doc-p1"];
  const calls = [
    ["send", "t3", "canary-sent-text-p1"],
    ["send", "--on", "studio", "t3", "canary-sent-text-p1"],
    ["keys", "t3", "canary-keys-p1", "Enter"],
    ["put", "t3", "canary-put-p1"],
    ["doc", "set", "notes", "canary-doc-p1"],
  ];
  const audit = audited(calls.length);
  await mcpCalls(audit, calls);
  expectNoCanary(audit.text(), canaries);
  expect(audit.records.map((record) => record.argv?.[0])).toEqual(["send", "send", "keys", "put", "doc"]);
});

test("P2: a quoted shell assignment is redacted whole, never split into words that keep part of it (#4031)", async () => {
  const canaries = ["canary-short-pass", "canary-run-pass", "canary-third-word"];
  const audit = audited(4);
  const session = await memberSession(audit, () => ({
    code: 0,
    ms: 1,
    stdout: "",
    stderr: "",
    timed_out: false,
    truncated: false,
  }));
  session.call("machine.exec", { line: 'export PASS="prefix canary-short-pass"' });
  session.call("machine.exec", { line: "PASS='a b canary-third-word' make build" });
  session.call("terminal.run", { line: 'env TOKEN="x y canary-run-pass" ./deploy', name: "d" });
  session.call("terminal.run", { line: 'sh -c "export K=\\"canary-third-word\\""' });
  await audit.written;
  session.close();
  expectNoCanary(audit.text(), canaries);
});

test("P3: credentials attached to a short option (-uVALUE, -pVALUE) never reach the audit log (#4031)", async () => {
  const canaries = ["canary-u-pass", "canary-p-pass", "canary-mcp-u", "canary-mcp-p", "canary-hdr"];
  const audit = audited(6);
  const session = await memberSession(audit, () => ({
    code: 0,
    ms: 1,
    stdout: "",
    stderr: "",
    timed_out: false,
    truncated: false,
  }));
  session.call("machine.exec", { argv: ["curl", "-uuser:canary-u-pass", "https://example.invalid"] });
  session.call("machine.exec", { argv: ["mysql", "-pcanary-p-pass", "db"] });
  session.call("machine.exec", { line: "curl -Hx-api:canary-hdr https://example.invalid" });
  await mcpCalls(audit, [
    ["exec", "curl -uuser:canary-mcp-u https://example.invalid"],
    ["exec", "--on", "studio", "mysql", "-pcanary-mcp-p"],
    ["run", "--name", "w", "--", "mysql", "-pcanary-mcp-p"],
  ]);
  session.close();
  expectNoCanary(audit.text(), canaries);
});
