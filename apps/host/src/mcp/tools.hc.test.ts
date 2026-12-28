import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { openOnCore, spawnHcLink } from "../mesh/hc-machines.ts";
import type { PushLink } from "../push/push-stream.ts";
import { createHcSession, type HcSession } from "../testing/hc-session.ts";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hcCli } from "./hc-cli.ts";
import { knownVerbs, TYPING_OPTIONS } from "./one-tool.ts";
import { serveMcpLines } from "./serve.ts";
import { SCOPES } from "../state/scopes.ts";

setDefaultTimeout(30_000);
let session: HcSession;
beforeAll(() => {
  session = createHcSession("doriface-mcp-tools-test");
});
afterAll(async () => {
  await session.dispose();
});

test("the one tool runs real hc commands on the host's session: ls, exec, and a file written from stdin then read", async () => {
  const target = { hc: session.hc, session: session.name, env: session.env };
  const replies = new Map<number, PromiseWithResolvers<unknown>>();
  let onData: ((bytes: Uint8Array) => unknown) | undefined;
  let onClose: (() => void) | undefined;
  const link: PushLink = {
    send: (bytes) => {
      const reply: unknown = JSON.parse(new TextDecoder().decode(bytes));
      replies.get(Number(Reflect.get(Object(reply), "id")))?.resolve(reply);
    },
    onData: (handler) => {
      onData = handler;
    },
    onClose: (handler) => {
      onClose = handler;
    },
    close: () => onClose?.(),
  };
  serveMcpLines(link, {
    hostVersion: "0",
    scopes: () => SCOPES,
    runHc: hcCli(target),
    openHc: () => openOnCore(spawnHcLink(target), target),
  });
  const run = async (id: number, args: readonly string[], stdin?: string): Promise<unknown> => {
    const reply = Promise.withResolvers<unknown>();
    replies.set(id, reply);
    const params = {
      _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28" },
      name: "doriterm",
      arguments: { args, stdin },
    };
    onData?.(new TextEncoder().encode(`${JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params })}\n`));
    return Reflect.get(Object(Reflect.get(Object(await reply.promise), "result")), "structuredContent");
  };
  const listed = await run(1, ["ls"]);
  expect(listed).toMatchObject({ exitCode: 0 });
  expect(JSON.parse(String(Reflect.get(Object(listed), "stdout")))).toMatchObject({ terminals: [] });
  expect(await run(2, ["exec", "echo hello from hc"])).toMatchObject({ exitCode: 0, stdout: "hello from hc\n" });
  const path = join(mkdtempSync(join(tmpdir(), "dh-one-tool-")), "note.txt");
  expect(await run(3, ["file", "write", path], "written over MCP\n")).toMatchObject({ exitCode: 0 });
  expect(String(Reflect.get(Object(await run(4, ["file", "read", path])), "stdout"))).toContain("written over MCP");
  // A program that asks for a permission, on a real screen: keys do not reach it, the way back does.
  const asks = join(
    import.meta.dir,
    "../../../../packages/protocol/src/testing/claude-screens/2.1.356-200x120-bash-1lines-no-phone-yet.txt",
  );
  const script = `printf '\\033]7501;state=blocked:kind=permission:app=claude-code\\033\\\\'; cat '${asks}'; read -r x; echo "got $x"; sleep 60`;
  const started = await run(5, ["run", "--bg", "--name", "asks", "--", "sh", "-c", script]);
  expect(started).toMatchObject({ exitCode: 0 });
  await run(6, ["wait", "asks", "--output", "esc to cancel", "--timeout", "10"]);
  expect(await run(7, ["keys", "asks", "enter"])).toMatchObject({ kind: "person_only" });
  expect(await run(8, ["send", "asks", "yes", "--force"])).toMatchObject({ kind: "person_only" });
  const shown = String(Reflect.get(Object(await run(9, ["read", "asks"])), "stdout"));
  expect(shown).toContain("Do you want to proceed?");
  expect(shown).not.toContain("got ");
  expect(await run(10, ["kill", "asks"])).toMatchObject({ exitCode: 0 });
  onClose?.();
});

/** What hc prints about itself. */
async function helpOf(...args: readonly string[]): Promise<string> {
  const child = Bun.spawn([session.hc, ...args, "--help"], { env: session.env, stdout: "pipe", stderr: "ignore" });
  return new Response(child.stdout).text();
}

test("every command hc lists is judged: a new one is looked at before it is let through", async () => {
  const listed = (await helpOf()).split("Per command:")[0] ?? "";
  const verbs = [...listed.matchAll(/^ {2}([a-z]+)(?= )/gm)].map((match) => match[1] ?? "");
  expect(verbs).toContain("send");
  expect([...new Set(verbs)].filter((verb) => verb !== "hc" && !knownVerbs().includes(verb))).toEqual([]);
});

test("hc has one option about the notes of a terminal: to have none", async () => {
  const options = [...(await helpOf("run")).matchAll(/--[a-z-]*not[a-z-]*/g)].map(([name]) => name);
  expect([...new Set(options)]).toEqual(["--no-notify"]);
});

test("every option hc's typing commands take is known", async () => {
  for (const verb of ["send", "keys"]) {
    // oxlint-disable-next-line no-await-in-loop -- two short commands
    const options = [...(await helpOf(verb)).matchAll(/^ +(?:-\w, )?(--[a-z-]+)(?: (<))?/gm)];
    expect(options.length).toBeGreaterThan(1);
    for (const [, name = "", value] of options.filter(([, each]) => each !== "--help"))
      expect([name, TYPING_OPTIONS.get(name)]).toEqual([name, value !== undefined]);
  }
});
