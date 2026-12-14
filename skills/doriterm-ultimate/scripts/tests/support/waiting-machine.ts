// A machine for dt.agents.waiting / dt.agents.answer tests (#93): a scratch HOME holding one omo
// session record with an open question, a fake core whose machine.exec runs a real shell there (so
// the record reader and the thread-SDK sender run as they do on a machine), and a stand-in thread
// SDK where omo unpacks its runtime. The stand-in's send() records its arguments and lands as the
// engine records a delivery, unless HOME holds `swallow` (delivered, never recorded), `hold` (held
// behind the person's hold) or `refuse`;
// its list() answers the threads in HOME/threads.json, or refuses when HOME holds `unlisted`.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { waitingApi } from "../../src/agents-waiting.ts";
import { DoritermError } from "../../src/errors.ts";
import { fromBase64, rawOf, text, toBase64, type Raw } from "../../src/json.ts";
import type { Rpc } from "../../src/rpc.ts";

export const THREAD = "01a215d8-0000-7000-8000-000000000001";
export const REQUEST = "toolu_question_1";
export const QUESTION = {
  question: "Retire this lane's goal?",
  header: "Lane handoff",
  multiSelect: false,
  options: [
    { label: "Retire it", description: "end the goal" },
    { label: "Keep this lane", description: "keep going" },
  ],
};

export const line = (value: Raw): string => `${JSON.stringify(value)}\n`;

const RECORD = [
  { type: "session", id: THREAD, timestamp: "2026-11-27T07:00:00.000Z", cwd: "/w" },
  { type: "session_info", name: "thread-tool-familiar-args-s" },
  {
    type: "message",
    timestamp: "2026-11-27T07:09:00.000Z",
    message: {
      role: "assistant",
      content: [
        {
          type: "toolCall",
          id: REQUEST,
          name: "ask_user_question",
          arguments: { questions: [QUESTION], waitForAnswer: false },
        },
      ],
    },
  },
  {
    type: "message",
    timestamp: "2026-11-27T07:09:01.000Z",
    message: {
      role: "toolResult",
      toolCallId: REQUEST,
      toolName: "ask_user_question",
      details: { accepted: true, requestId: REQUEST, status: "pending" },
    },
  },
];

const THREAD_SDK = `import { appendFileSync, existsSync, readFileSync, readdirSync } from "node:fs";
export const createThreadSdk = async ({ agentDir }) => ({
  send: async (args) => {
    const home = process.env.HOME;
    if (existsSync(home + "/refuse")) return { kind: "error", error: { code: "not_found", message: "no such thread" } };
    appendFileSync(home + "/sent.jsonl", JSON.stringify({ agentDir, ...args }) + "\\n");
    if (existsSync(home + "/hold")) return { kind: "ok", delivery: { kind: "held" }, delivery_id: "d-1" };
    if (existsSync(home + "/swallow")) return { kind: "ok", delivery: { kind: "started" } };
    const dir = home + "/.omo/agent/sessions/--w--";
    const name = readdirSync(dir).find((each) => each.includes(args.thread));
    appendFileSync(dir + "/" + name, JSON.stringify({ type: "custom_message", customType: "session_control_delivery", content: args.text }) + "\\n");
    return { kind: "ok", delivery: { kind: "started" }, delivery_id: "d-1" };
  },
  list: async (args) => {
    const home = process.env.HOME;
    if (existsSync(home + "/unlisted")) return { kind: "error", error: { code: "store_unavailable", message: "no listing" } };
    const threads = existsSync(home + "/threads.json") ? JSON.parse(readFileSync(home + "/threads.json", "utf8")) : [];
    return { kind: "ok", threads, all_scope: args.all_scope };
  },
  dispose: async () => {},
});
`;

export type Term = { readonly address: string; readonly name?: string; readonly status?: Raw };

const wire = (term: Term): Raw => ({
  address: term.address,
  name: term.name ?? term.address,
  state: "live",
  labels: {},
  cwd: "/w",
  argv: ["omo"],
  ...(term.status === undefined ? {} : { status: term.status }),
});

const stringsOf = (raw: Raw): Record<string, string> =>
  Object.fromEntries(
    Object.entries(raw).filter((entry): entry is [string, string] => typeof entry[1] === "string"),
  );

export const waitingMachine = (terms: readonly Term[] = []) => {
  const home = mkdtempSync(join(tmpdir(), "dt-waiting-"));
  const sessions = join(home, ".omo", "agent", "sessions", "--w--");
  mkdirSync(sessions, { recursive: true });
  const record = join(sessions, `2026-11-27T07-00-00-000Z_${THREAD}.jsonl`);
  writeFileSync(record, RECORD.map(line).join(""));
  const sdkDir = join(home, ".omo", "binary-runtime", "9.9.9", "plugin", "runtime", "thread-sdk");
  mkdirSync(sdkDir, { recursive: true });
  writeFileSync(join(sdkDir, "sdk.js"), THREAD_SDK);
  const typed: string[] = [];
  const live = new Map(terms.map((each) => [each.address, each]));
  const rpc: Rpc = async (method, params = {}) => {
    const address = text(params, "terminal") ?? "";
    if (method === "terminal.list")
      return { terminals: [...live.values()].map(wire), machines: [] };
    const term = live.get(address);
    if (method === "terminal.get" && term !== undefined) return wire(term);
    if (method === "terminal.send") {
      typed.push(`${address}:${text(params, "text") ?? ""}`);
      live.set(address, { ...term, address, status: { state: "working" } });
      return { started: true, turn: 1 };
    }
    if (method === "machine.exec") {
      const child = Bun.spawn(["sh", "-c", text(params, "line") ?? ""], {
        env: { ...process.env, ...stringsOf(rawOf(params["env"])), HOME: home },
        stdin: new TextEncoder().encode(fromBase64(text(params, "input") ?? "")),
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, code] = await Promise.all([
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
        child.exited,
      ]);
      return { code, stdout: toBase64(stdout), stderr: toBase64(stderr), ms: 1 };
    }
    throw new DoritermError("missing", `the fake core has no ${method} ${address}`, "add it");
  };
  const api = waitingApi(rpc, undefined, { sleep: async () => {}, readBacks: 3 });
  return {
    home,
    record,
    typed,
    api,
    firstRow: async () => {
      const [row] = (await api.waiting()).rows;
      if (row === undefined) throw new Error("nothing waits");
      return row;
    },
    sdkSends: (): string => {
      try {
        return readFileSync(join(home, "sent.jsonl"), "utf8");
      } catch {
        return "";
      }
    },
    [Symbol.dispose]: () => rmSync(home, { recursive: true, force: true }),
  };
};

export const codeOf = (promise: Promise<unknown>): Promise<string> =>
  promise.then(
    () => "resolved",
    (error: unknown) => (error instanceof DoritermError ? error.code : String(error)),
  );
