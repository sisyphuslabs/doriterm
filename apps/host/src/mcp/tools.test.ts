import { HcRpcError, MESH_APPROVAL_DOC, MESH_OFFER_DOC, MESH_STATUS_DOC, SOLO_JOINS_DOC } from "@doriface/protocol";
import { ASKS_DOC } from "@doriface/protocol/panels";
import { readFileSync } from "node:fs";
import { describe, expect, test } from "bun:test";
import type { Status } from "@doriface/protocol";
import type { PushLink } from "../push/push-stream.ts";
import type { CliResult } from "./hc-cli.ts";
import { questionsRefusal } from "./questions-refusal.ts";
import { type HcCaller, serveMcpLines } from "./serve.ts";
import { type Scope, SCOPES } from "../state/scopes.ts";

const META = { "io.modelcontextprotocol/protocolVersion": "2026-07-28" };
const SKILL = [
  { path: "SKILL.md", text: "# Doriterm\nRead me first." },
  { path: "references/hc.md", text: "# hc" },
];
const enc = new TextEncoder();
const dec = new TextDecoder();

interface Call {
  readonly method: string;
  readonly params: object;
  readonly signal: AbortSignal;
  readonly answer: PromiseWithResolvers<unknown>;
}

/** A link, a core and an hc CLI driven by hand: each reply resolves the next waiter, each core call waits for the test. */
function rig(scopes: readonly Scope[] | "none given" = SCOPES) {
  const refusals: string[] = [];
  const replies: unknown[] = [];
  const waiters: (() => void)[] = [];
  let onData: ((bytes: Uint8Array) => unknown) | undefined;
  let onLinkClose: (() => void) | undefined;
  let closedWith: { readonly code: number | undefined; readonly reason: string | undefined } | undefined;
  const calls: Call[] = [];
  const called: (() => void)[] = [];
  const argvs: (readonly string[])[] = [];
  let onRun: (() => void) | undefined;
  let failing: number | undefined;
  let unread = false;
  let coreClosed: ((error: Error | undefined) => void) | undefined;
  let opened = 0;
  let looks: { readonly status: Status | null; readonly screen: string } | undefined;
  const children = new Map<string, object>();
  const link: PushLink = {
    send: (bytes) => {
      const text = dec.decode(bytes);
      expect(text.endsWith("\n")).toBe(true);
      expect(text.indexOf("\n")).toBe(text.length - 1);
      replies.push(JSON.parse(text));
      waiters.shift()?.();
    },
    onData: (handler) => {
      onData = handler;
    },
    onClose: (handler) => {
      onLinkClose = handler;
    },
    close: (code, reason) => {
      closedWith = { code, reason };
      waiters.shift()?.();
    },
  };
  const core: HcCaller = {
    callByName: (method, params, { signal }) => {
      const answer = Promise.withResolvers<unknown>();
      calls.push({ method, params, signal, answer });
      const address = String(Reflect.get(params, "terminal"));
      const child = children.get(address);
      if (child !== undefined) answer.resolve({ address, state: "live", status: null, ...child });
      else if (looks !== undefined && method === "terminal.get")
        answer.resolve({ address, state: "live", status: looks.status });
      if (looks !== undefined && method === "terminal.read") answer.resolve(unread ? {} : { text: looks.screen });
      signal.addEventListener("abort", () => answer.reject(new Error("aborted")));
      called.shift()?.();
      return answer.promise;
    },
    subscribe: () => Promise.reject(new Error("this rig serves no events")),
    onClose: (listener) => {
      coreClosed = listener;
    },
    close: () => {},
  };
  serveMcpLines(link, {
    hostVersion: "1.2.3",
    skill: SKILL,
    scopes: scopes === "none given" ? undefined : () => scopes,
    drawPause: () => Promise.resolve(),
    refused: (needs) => void refusals.push(needs ?? "not offered"),
    runHc: (argv): Promise<CliResult> => {
      argvs.push(argv);
      onRun?.();
      const exitCode = argv[0] === "get" || argvs.length - 1 === failing ? 1 : 0;
      return Promise.resolve({
        exitCode,
        stdout: `ran ${argv.join(" ")}\n`,
        stderr: "",
        truncated: false,
        timedOut: false,
      });
    },
    openHc: () => {
      opened += 1;
      return Promise.resolve(core);
    },
  });
  const send = (message: object): void => void onData?.(enc.encode(`${JSON.stringify(message)}\n`));
  const run = (id: number, args: unknown, extra: object = {}): void =>
    send({
      jsonrpc: "2.0",
      id,
      method: "tools/call",
      params: { _meta: META, name: "doriterm", arguments: { args, ...extra } },
    });
  const reply = (): Promise<void> => new Promise((resolve) => waiters.push(resolve));
  const coreCall = (): Promise<void> => new Promise((resolve) => called.push(resolve));
  return {
    /** What a look at any terminal finds from now on; without it each look waits for the test. */
    shows: (status: Status | null, screen: string): void => void (looks = { status, screen }),
    /** The command at this place, from 0, exits with 1. */
    fails: (at: number): void => void (failing = at),
    /** From now on the core shows no screen. */
    unread: (): void => void (unread = true),
    /** What happens as a command runs. */
    onRun: (then: () => void): void => void (onRun = then),
    /** Another terminal, with these facts. */
    child: (address: string, facts: object): void => void children.set(address, facts),
    refusals,
    replies,
    calls,
    argvs,
    send,
    run,
    reply,
    coreCall,
    opened: () => opened,
    closed: () => closedWith,
    dropCore: () => coreClosed?.(new Error("the pipe closed")),
    endSession: () => onLinkClose?.(),
  };
}
const content = (reply: unknown): unknown =>
  Reflect.get(Object(Reflect.get(Object(reply), "result")), "structuredContent");

test("tools/list answers exactly one tool, doriterm, whose description opens by pointing at the skill", () => {
  const r = rig();
  r.send({ jsonrpc: "2.0", id: 1, method: "tools/list", params: { _meta: META } });
  const tools: { name: string; description: string }[] = Reflect.get(
    Object(Reflect.get(Object(r.replies[0]), "result")),
    "tools",
  );
  expect(tools.map((tool) => tool.name)).toEqual(["doriterm"]);
  expect(tools[0]?.description.startsWith("Read doriterm://skill/SKILL.md before your first call")).toBe(true);
  expect(r.opened()).toBe(0);
});

test('the skill is a resource and a prompt, and args ["skill"] answers its text for clients that read neither', async () => {
  const r = rig();
  r.send({
    jsonrpc: "2.0",
    id: 1,
    method: "resources/read",
    params: { _meta: META, uri: "doriterm://skill/SKILL.md" },
  });
  expect(r.replies[0]).toMatchObject({
    result: { contents: [{ uri: "doriterm://skill/SKILL.md", text: SKILL[0]?.text }] },
  });
  r.send({ jsonrpc: "2.0", id: 2, method: "prompts/get", params: { _meta: META, name: "doriterm" } });
  expect(r.replies[1]).toMatchObject({ result: { messages: [{ role: "user", content: { text: SKILL[0]?.text } }] } });
  const answered = r.reply();
  r.run(3, ["skill"]);
  await answered;
  expect(content(r.replies[2])).toEqual({ exitCode: 0, stdout: SKILL[0]?.text, stderr: "" });
});

test("an MCP session neither reads nor writes the documents of the owner's joins and invites (#2993)", async () => {
  const r = rig();
  const names = [MESH_APPROVAL_DOC, MESH_OFFER_DOC, MESH_STATUS_DOC, SOLO_JOINS_DOC];
  const calls = names.flatMap((name) => [
    ["doc", "get", name],
    ["doc", "set", name, "{}"],
  ]);
  const replies = Promise.all(calls.map(() => r.reply()));
  for (const [id, args] of calls.entries()) r.run(id, args);
  await replies;
  expect(r.calls).toEqual([]);
  for (const reply of r.replies)
    expect(reply).toMatchObject({ result: { isError: true, structuredContent: { kind: "refused" } } });
  const reached = r.coreCall();
  r.run(99, ["doc", "set", "notes", "1"]);
  await reached;
  expect(r.calls[0]).toMatchObject({ method: "doc.set", params: { name: "notes" } });
});

test("an MCP session with every scope neither reads nor answers an agent's question to the person (#5510)", async () => {
  const r = rig();
  const replies = Promise.all([r.reply(), r.reply()]);
  r.run(1, ["doc", "get", ASKS_DOC]);
  r.run(2, ["doc", "set", ASKS_DOC, "{}"]);
  await replies;
  expect(r.calls).toEqual([]);
  const message = questionsRefusal({ name: ASKS_DOC });
  expect(message).toBeString();
  for (const reply of r.replies)
    expect(reply).toMatchObject({ result: { isError: true, structuredContent: { kind: "refused", message } } });
});

test("an hc verb runs as the hc CLI with exactly the args given; a nonzero exit is a tool error with its output", async () => {
  const r = rig();
  r.shows({ app: "claude-code", state: "idle" }, "❯ ");
  const sent = r.reply();
  r.run(1, ["send", "t3", "hello there"]);
  await sent;
  const got = r.reply();
  r.run(2, ["get", "t9"]);
  await got;
  expect(r.argvs).toEqual([
    ["send", "t3", "hello there"],
    ["get", "t9"],
  ]);
  expect(r.replies[0]).toMatchObject({
    id: 1,
    result: { isError: false, structuredContent: { exitCode: 0, stdout: "ran send t3 hello there\n" } },
  });
  expect(r.replies[1]).toMatchObject({ id: 2, result: { isError: true, structuredContent: { exitCode: 1 } } });
  // The one connection to the core is what the terminal was looked at with, before the text went in.
  expect(r.opened()).toBe(1);
});

test("a refused verb and a verb outside the session's scopes answer a tool error and run nothing", async () => {
  const r = rig(["read"]);
  const all = Promise.all([r.reply(), r.reply(), r.reply()]);
  r.run(1, ["attach", "t1"]);
  r.run(2, ["send", "t1", "rm -rf ~"]);
  r.run(3, ["ls"]);
  await all;
  expect(content(r.replies[0])).toMatchObject({ kind: "refused" });
  expect(content(r.replies[1])).toEqual({ kind: "refused", message: expect.stringContaining("needs the act scope") });
  expect(r.argvs).toEqual([["ls"]]);
});

test("arguments that do not fit are invalid params; any other tool name is unknown", () => {
  const r = rig();
  r.run(1, "ls");
  r.run(2, ["ls"], { timeoutSeconds: 601 });
  r.send({
    jsonrpc: "2.0",
    id: 3,
    method: "tools/call",
    params: { _meta: META, name: "terminal_list", arguments: {} },
  });
  expect(r.replies).toEqual([
    { jsonrpc: "2.0", id: 1, error: { code: -32602, message: "Invalid params: args must be a list of strings" } },
    {
      jsonrpc: "2.0",
      id: 2,
      error: { code: -32602, message: "Invalid params: timeoutSeconds must be a whole number from 1 to 600" },
    },
    { jsonrpc: "2.0", id: 3, error: { code: -32602, message: "Unknown tool: terminal_list" } },
  ]);
});

test("doc get reaches the core with its method, and a herdr-core error comes back as a tool error with its kind", async () => {
  const r = rig();
  const reached = r.coreCall();
  r.run(4, ["doc", "get", "layout"]);
  await reached;
  expect(r.calls[0]).toMatchObject({ method: "doc.get", params: { name: "layout" } });
  const answered = r.reply();
  r.calls[0]?.answer.reject(new HcRpcError({ code: -32000, message: "not_found", data: { kind: "not_found" } }));
  await answered;
  expect(r.replies[0]).toMatchObject({ id: 4, result: { isError: true, structuredContent: { kind: "not_found" } } });
});

test("notifications/cancelled aborts the core call and nothing is written for it", async () => {
  const r = rig();
  const reached = r.coreCall();
  r.run(5, ["doc", "get", "a"]);
  await reached;
  r.send({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: 5 } });
  expect(r.calls[0]?.signal.aborted).toBe(true);
  // A later call is answered first, proving the cancelled one wrote nothing before it.
  const answered = r.reply();
  r.run(6, ["ls"]);
  await answered;
  expect(r.replies).toHaveLength(1);
  expect(r.replies[0]).toMatchObject({ id: 6 });
});

test("two core calls that settle out of order are both answered on one connection, each on one whole line", async () => {
  const r = rig();
  const both = Promise.all([r.coreCall(), r.coreCall()]);
  r.run(7, ["doc", "get", "a"]);
  r.run(8, ["doc", "get", "b"]);
  await both;
  expect(r.opened()).toBe(1);
  const first = r.reply();
  r.calls[1]?.answer.resolve({ text: "b" });
  await first;
  const second = r.reply();
  r.calls[0]?.answer.resolve({ text: "a" });
  await second;
  expect(r.replies.map((reply) => JSON.stringify(reply).match(/"id":(\d+)/)?.[1])).toEqual(["8", "7"]);
});

test("the pipe to the core dying answers the call in flight as unavailable, then ends the session 1011", async () => {
  const r = rig();
  const reached = r.coreCall();
  r.run(9, ["doc", "get", "a"]);
  await reached;
  r.dropCore();
  expect(r.closed()).toBeUndefined();
  const answered = r.reply();
  r.calls[0]?.answer.reject(new Error("connection is closed"));
  await answered;
  expect(r.replies[0]).toMatchObject({ id: 9, result: { isError: true, structuredContent: { kind: "unavailable" } } });
  expect(r.closed()).toEqual({ code: 1011, reason: "the connection to the core closed" });
});

test("ending the session aborts calls in flight", async () => {
  const r = rig();
  const reached = r.coreCall();
  r.run(11, ["doc", "get", "a"]);
  await reached;
  r.endSession();
  expect(r.calls[0]?.signal.aborted).toBe(true);
});

/** One command per scope a session may hold beyond looking at terminals. */
const NEEDS = [
  ["files", ["file", "read", "/tmp/a"]],
  ["files", ["file", "list", "/tmp"]],
  ["files", ["file", "stat", "/tmp"]],
  ["files", ["file", "glob", "/tmp", "*"]],
  ["files", ["file", "grep", "/tmp", "x"]],
  ["files", ["file", "bytes", "/tmp/a"]],
  ["files", ["doc", "get", "layout"]],
  ["act", ["exec", "uname"]],
  ["act", ["run", "--bg", "claude"]],
  ["act", ["send", "t1", "x"]],
  ["act", ["keys", "t1", "enter"]],
  ["act", ["kill", "t1"]],
  ["act", ["put", "t1", "notes.txt"]],
  ["act", ["file", "write", "/tmp/a"]],
  ["act", ["file", "edit", "/tmp/a"]],
  ["act", ["doc", "set", "a", "b"]],
  ["mesh", ["mesh", "invite", "device"]],
  ["mesh", ["mesh", "join", "n1", "approve", "1"]],
  ["mesh", ["mesh", "leave"]],
  ["mesh", ["devices", "revoke", "d1"]],
] as const satisfies readonly (readonly [Scope, readonly string[]])[];

test.each(NEEDS)("a session without the %s scope is refused %j, and the refusal is reported", async (scope, args) => {
  for (const held of ["none given", SCOPES.filter((other) => other !== scope)] as const) {
    const r = rig(held);
    const answered = r.reply();
    r.run(1, args);
    // oxlint-disable-next-line no-await-in-loop -- one session after the other
    await answered;
    expect(content(r.replies[0])).toEqual({
      kind: "refused",
      message: expect.stringContaining(`needs the ${scope} scope`),
    });
    expect(r.refusals).toEqual([scope]);
    expect([r.argvs, r.opened()]).toEqual([[], 0]);
  }
});

test.each(NEEDS)("a session holding read and %s is not refused %j", (scope, args) => {
  const r = rig(["read", scope]);
  r.run(1, args);
  expect(r.refusals).toEqual([]);
});

test("a session no pairing gave more to looks at terminals, and a command that is not offered is reported", async () => {
  const r = rig("none given");
  for (const [id, args] of [["ls"], ["get", "t1"], ["read", "t1"], ["wait", "t1"], ["machine", "ls"]].entries()) {
    const answered = r.reply();
    r.run(id, args);
    // oxlint-disable-next-line no-await-in-loop -- one call after the other
    await answered;
  }
  expect(r.argvs.map(([verb]) => verb)).toEqual(["ls", "get", "read", "wait", "machine"]);
  expect(r.refusals).toEqual([]);
  r.run(9, ["frobnicate"]);
  expect(r.refusals).toEqual(["not offered"]);
});

test("a refusal names the scope, what the session holds and the pairing that gives both", async () => {
  const r = rig(["read", "files"]);
  const answered = r.reply();
  r.run(1, ["exec", "uname"]);
  await answered;
  const message = String(Reflect.get(Object(content(r.replies[0])), "message"));
  expect(message).toContain("needs the act scope");
  expect(message).toContain("holds only read, files");
  expect(message).toContain("doriface-host pair --mcp files,act");
  expect(message).toContain("doriface-host connect --mcp <link>");
});

const signIn = (name: string): string =>
  readFileSync(`${import.meta.dir}/../../../../packages/protocol/src/testing/sign-in-screens/${name}.txt`, "utf8");
const RECORDED = `${import.meta.dir}/../../../../packages/protocol/src/testing/claude-screens`;
const screenOf = (name: string): string => readFileSync(`${RECORDED}/2.1.356-${name}.txt`, "utf8");
const waits = (kind: string): Status => ({ app: "claude-code", state: "blocked", kind });
const TYPING: string[][] = [
  ["send", "t3", "yes", "--force"],
  ["send", "t3", "yes"],
  ["send", "--timeout", "5", "box/t3", "yes", "--force"],
  ["keys", "t3", "enter"],
  ["keys", "--json", "box/t3", "1"],
];

describe.each([
  ["a permission", waits("permission"), screenOf("200x120-bash-1lines-no-phone-yet")],
  ["a permission the agent calls a question", waits("question"), screenOf("200x120-bash-1lines-no-phone-yet")],
  [
    "a permission of an agent that says it works",
    { ...waits("question"), state: "working" },
    screenOf("200x120-bash-1lines-no-phone-yet"),
  ],
  ["a permission shown only in part", waits("permission"), screenOf("36x23-bash-30lines-question-first")],
  ["a plan", waits("permission"), screenOf("200x120-plan-short-no-phone-yet")],
  ["a sign-in", waits("auth"), "Paste code here"],
  ["the choice of a sign-in, idle", { app: "claude-code", state: "idle" }, signIn("claude-2.1.356-200x120-menu")],
  ["the place for a sign-in code, idle", { app: "claude-code", state: "idle" }, signIn("claude-2.1.356-200x120-code")],
  ["the place for a key, with no word of its own", null, signIn("codex-0.179.0-200x120-key")],
  ["an agent in a state that is not known", { app: "omo", state: "waiting" }, "Continue? [Y/n]"],
  ["another agent's question", { ...waits("question"), app: "omo" }, "Continue? [Y/n]"],
] as const)("while %s stands in the terminal", (_, status, screen) => {
  test.each(TYPING)("%s %s types nothing: a person answers", async (...args) => {
    const r = rig();
    r.shows(status, screen);
    const answered = r.reply();
    r.run(1, args);
    await answered;
    expect(content(r.replies[0])).toEqual({ kind: "person_only", message: expect.stringContaining("by a person") });
    expect(r.replies[0]).toMatchObject({ result: { isError: true } });
    expect([r.argvs, r.refusals]).toEqual([[], ["a person"]]);
    expect(JSON.stringify(r.replies)).not.toContain("probe-");
  });
});

describe("keys and text go in", () => {
  test.each([
    ["a whole question to choose from", waits("question"), screenOf("200x120-question-single-choice-no-phone-yet")],
    ["an agent at its input line", { app: "claude-code", state: "idle" }, "❯ "],
    ["a shell", null, "~/work $ "],
  ] as const)("with %s", async (_, status, screen) => {
    const r = rig();
    r.shows(status, screen);
    for (const [id, args] of TYPING.entries()) {
      const answered = r.reply();
      r.run(id, args);
      // oxlint-disable-next-line no-await-in-loop -- one call after the other
      await answered;
    }
    expect(r.argvs).toEqual(TYPING);
    expect(r.refusals).toEqual([]);
  });

  test("interrupt always, without a look: it only declines", async () => {
    const r = rig();
    const answered = r.reply();
    r.run(1, ["interrupt", "t3"]);
    await answered;
    expect([r.argvs, r.opened()]).toEqual([[["interrupt", "t3"]], 0]);
  });
});

/** Ends a terminal with these facts, while its parent shows this. */
const kill = async (facts: object, [status, screen]: readonly [Status | null, string]) => {
  const r = rig();
  r.shows(status, screen);
  r.child("t5", facts);
  const answered = r.reply();
  r.run(1, ["kill", "t5"]);
  await answered;
  return { argvs: r.argvs, content: content(r.replies[0]) };
};

describe("keys of one call", () => {
  const IDLE: Status = { app: "claude-code", state: "idle" };

  test("go in one by one, each after a look", async () => {
    const r = rig();
    r.shows(IDLE, "❯ ");
    const answered = r.reply();
    r.run(1, ["keys", "--json", "t3", "up", "enter", "-"]);
    await answered;
    expect(r.argvs).toEqual([
      ["keys", "--json", "--", "t3", "up"],
      ["keys", "--json", "--", "t3", "enter"],
      ["keys", "--json", "--", "t3", "-"],
    ]);
    expect(r.calls.filter(({ method }) => method === "terminal.read").length).toBe(3);
    expect(content(r.replies[0])).toMatchObject({ exitCode: 0 });
  });

  test("end where a person is asked, and the answer says how many went in", async () => {
    const r = rig();
    r.shows(IDLE, "❯ ");
    r.onRun(() => r.shows(waits("permission"), screenOf("200x120-bash-1lines-no-phone-yet")));
    const answered = r.reply();
    r.run(1, ["keys", "t3", "enter", "1", "enter"]);
    await answered;
    expect(r.argvs).toEqual([["keys", "--", "t3", "enter"]]);
    expect(content(r.replies[0])).toEqual({
      kind: "person_only",
      message: expect.stringMatching(/^1 of 3 keys went in/),
    });
    expect(r.refusals).toEqual(["a person"]);
  });

  test("end at one that does not go in, and at a terminal that cannot be looked at any more", async () => {
    const bad = rig();
    bad.shows(IDLE, "❯ ");
    bad.fails(1);
    let answered = bad.reply();
    bad.run(1, ["keys", "t3", "up", "nokey", "enter"]);
    await answered;
    expect(bad.argvs.length).toBe(2);
    expect(content(bad.replies[0])).toMatchObject({
      exitCode: 1,
      stderr: expect.stringContaining("1 of 3 keys went in"),
    });

    const gone = rig();
    gone.shows(IDLE, "❯ ");
    gone.onRun(() => gone.unread());
    answered = gone.reply();
    gone.run(1, ["keys", "t3", "up", "enter"]);
    await answered;
    expect(gone.argvs.length).toBe(1);
    expect(content(gone.replies[0])).toEqual({
      kind: "unavailable",
      message: expect.stringMatching(/^1 of 2 keys went in/),
    });
  });
});

describe("a terminal whose parent gets notes about it", () => {
  const LOGIN = [{ app: "claude-code", state: "idle" }, signIn("claude-2.1.356-200x120-menu")] as const;
  test("is not ended while a person is asked in that parent", async () => {
    expect(await kill({ parent: "t3", notify: true }, LOGIN)).toEqual({
      argvs: [],
      content: { kind: "person_only", message: expect.stringContaining("by a person") },
    });
  });

  test.each([
    ["one that gets none", { parent: "t3", notify: false }, LOGIN],
    ["no parent", { parent: null, notify: true }, LOGIN],
    ["one at its input line", { parent: "t3", notify: true }, [{ app: "claude-code", state: "idle" }, "❯ "]],
    ["one that is blocked", { parent: "t3", notify: true }, [waits("permission"), LOGIN[1]]],
  ] as const)("with %s, it is ended", async (_, facts, parent) => {
    expect((await kill(facts, parent)).argvs).toEqual([["kill", "t5"]]);
  });
});

test("a command that names no one terminal plainly runs nothing", async () => {
  const r = rig();
  r.shows(null, "~/work $ ");
  const answered = r.reply();
  r.run(1, ["send", "--on", "box", "t7", "yes"]);
  await answered;
  expect(content(r.replies[0])).toEqual({ kind: "refused", message: expect.stringContaining("one terminal") });
  expect([r.argvs, r.opened()]).toEqual([[], 0]);
});

test("a core that cannot show the terminal lets nothing in", async () => {
  const r = rig();
  const reached = r.coreCall();
  const answered = r.reply();
  r.run(1, ["keys", "t3", "enter"]);
  await reached;
  for (const call of r.calls) call.answer.reject(new Error("the core did not answer"));
  await answered;
  expect(r.replies[0]).toMatchObject({ result: { isError: true } });
  expect(r.argvs).toEqual([]);
});
