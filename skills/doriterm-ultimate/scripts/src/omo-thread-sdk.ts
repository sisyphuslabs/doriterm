// omo's own thread SDK, run on a machine: that machine's bun loads `createThreadSdk` from the newest
// omo runtime installed there (~/.omo/binary-runtime/<version>/plugin/runtime/thread-sdk/sdk.js,
// or beside a packaged omo) and makes one call: `send` (an answer, keyed so a retry lands once) or
// `list` (the threads the account lists). No omo CLI process runs; each answer is the SDK's typed
// result.
import { DoritermError } from "./errors.ts";
import { list, parseJson, rawOf, text } from "./json.ts";
import { machineFor } from "./machine.ts";
import { isNoOmo, omoHint } from "./omo-needed.ts";
import type { Rpc } from "./rpc.ts";

const THREAD_SDK_CALL = `const { existsSync, readdirSync, realpathSync } = await import("node:fs");
const { dirname, join } = await import("node:path");
const home = process.env.HOME ?? "";
const SDK = join("thread-sdk", "sdk.js");
const newer = (a, b) => {
  const pa = a.split(/[.-]/).map(Number), pb = b.split(/[.-]/).map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pb[i] ?? 0) - (pa[i] ?? 0);
  return 0;
};
const runtimes = [];
const launcher = join(home, ".local", "bin", "omo");
if (existsSync(launcher)) runtimes.push(join(dirname(realpathSync(launcher)), "..", "plugin", "runtime"));
const unpacked = join(home, ".omo", "binary-runtime");
if (existsSync(unpacked)) for (const version of readdirSync(unpacked).sort(newer)) runtimes.push(join(unpacked, version, "plugin", "runtime"));
const runtime = runtimes.find((each) => existsSync(join(each, SDK)));
if (runtime === undefined) {
  console.log(JSON.stringify({ result: { kind: "error", error: { code: "no_thread_sdk", message: "no omo runtime with a thread SDK under " + home } } }));
  process.exit(0);
}
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(PI_|SENPI_|OMO_|DT_)/.test(key)));
const { createThreadSdk } = await import(join(runtime, SDK));
const sdk = await createThreadSdk({ agentDir: join(home, ".omo", "agent"), cwd: home, uid: process.getuid?.() ?? 0, user: process.env.USER ?? "", env });
let result;
try {
  result = process.env.DT_OP === "list"
    ? await sdk.list({ all_scope: true })
    : await sdk.send({ thread: process.env.DT_THREAD, text: process.env.DT_TEXT, all_scope: true, idempotency_key: process.env.DT_KEY });
} catch (error) {
  result = { kind: "error", error: { code: "transport_closed", message: String(error) } };
} finally {
  await sdk.dispose?.();
}
console.log(JSON.stringify({ runtime, result }));
process.exit(0);`;

const RUN = `b=$(command -v bun || echo "$HOME/.bun/bin/bun"); "$b" -e "$DT_CALL"`;

const call = async (
  rpc: Rpc,
  caller: string | undefined,
  machine: string,
  env: Readonly<Record<string, string>>,
) => {
  const ran = await machineFor(rpc, machine, caller).exec(RUN, {
    env: { DT_CALL: THREAD_SDK_CALL, ...env },
    timeoutSeconds: 120,
  });
  const result = rawOf(rawOf(parseJson(ran.stdout.trim().split("\n").at(-1) ?? ""))["result"]);
  const error = rawOf(result["error"]);
  const ok = ran.exitCode === 0 && text(result, "kind") === "ok";
  const why = `${text(error, "code") ?? `exit ${ran.exitCode ?? "none"}`} ${text(error, "message") ?? ran.stderr.trim()}`;
  return { ok, result, why };
};

/** What the thread SDK did with a send: `started`, `queued`, `held` (behind a hold only the person releases), ... */
export type Delivered = { readonly kind: string; readonly id: string | undefined };

/** Delivers `message` to `thread` on `machine` through omo's thread SDK, once per `key`. */
export const sendToThread = async (
  rpc: Rpc,
  caller: string | undefined,
  machine: string,
  delivery: { readonly thread: string; readonly message: string; readonly key: string },
): Promise<Delivered> => {
  const env = {
    DT_OP: "send",
    DT_THREAD: delivery.thread,
    DT_TEXT: delivery.message,
    DT_KEY: delivery.key,
  };
  const { ok, result, why } = await call(rpc, caller, machine, env);
  if (ok) {
    return {
      kind: text(rawOf(result["delivery"]), "kind") ?? "unknown",
      id: text(result, "delivery_id"),
    };
  }
  throw new DoritermError(
    "not_delivered",
    `omo's thread SDK did not send to ${delivery.thread} on ${machine}: ${why}`,
    isNoOmo(why)
      ? omoHint("answer")
      : "read the thread, then retry: the send is keyed by the request id, so it lands once",
  );
};

/** The ids of the threads omo's thread SDK lists from `machine` (every workspace, every device). */
export const listedThreads = async (
  rpc: Rpc,
  caller: string | undefined,
  machine: string,
): Promise<ReadonlySet<string>> => {
  const { ok, result, why } = await call(rpc, caller, machine, { DT_OP: "list" });
  if (!ok) {
    throw new DoritermError(
      "threads_unlisted",
      `omo's thread SDK did not list the threads on ${machine}: ${why}`,
      isNoOmo(why)
        ? omoHint("threads")
        : "whether each session is still listed is unknown; read the thread before answering it",
    );
  }
  return new Set(list(result, "threads").flatMap((each) => text(rawOf(each), "thread") ?? []));
};
