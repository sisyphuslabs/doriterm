import { homedir } from "node:os";
import { basename, resolve } from "node:path";
import { CALL_WAIT_MAX_MS } from "../src/bunshin/wire.ts";
import { hcRpc } from "../src/rpc.ts";
import { callWorker } from "./call.ts";
import { realClock } from "./clock.ts";
import { localHandlers } from "./handlers.ts";
import { UnsafeStateRootError } from "./owned-paths.ts";
import { endpointPaths } from "./paths.ts";
import { runPty } from "./pty/main.ts";
import { treeUsed } from "./tree-update.ts";
import { startWorker } from "./worker.ts";

// The worker bounds every wait by CALL_WAIT_MAX_MS; past that and a margin it is not answering.
const CALL_BUDGET_MS = CALL_WAIT_MAX_MS + 30_000;

// An installed tree is `endpoint/tree/<hash16>/`, holding this folder beside `src/`.
const TREE = resolve(import.meta.dir, "..");

const usage = (): never => {
  console.error(
    "usage: main.ts call < request.json | main.ts serve --machine-id <id> | main.ts pty <session> -- <program> [args...]",
  );
  process.exit(64);
};

const call = async (): Promise<void> => {
  treeUsed(TREE, realClock);
  const line = (await Bun.stdin.text()).split("\n")[0] ?? "";
  const paths = endpointPaths(process.env, homedir());
  const reply = await callWorker(paths.socket, line, realClock, CALL_BUDGET_MS);
  // process.exit right after process.stdout.write drops what a pipe has not taken yet (a reply was
  // cut at 65,536 bytes on a real machine); Bun.write resolves once every byte is written.
  await Bun.write(Bun.stdout, `${JSON.stringify(reply)}\n`);
  process.exit(0);
};

const serve = async (args: readonly string[]): Promise<void> => {
  const at = args.indexOf("--machine-id");
  const machineId = at === -1 ? undefined : args[at + 1];
  if (machineId === undefined || machineId === "") return usage();
  const paths = endpointPaths(process.env, homedir());
  const worker = await startWorker({
    paths,
    machineId,
    tree: basename(TREE),
    clock: realClock,
    handlers: localHandlers({
      env: process.env,
      rpcOf: hcRpc,
      now: Date.now,
      recorder: {
        bun: process.execPath,
        main: resolve(import.meta.dir, "main.ts"),
        clock: realClock,
      },
    }),
    pid: process.pid,
    execPath: process.execPath,
    platform: process.platform,
    leave: (code) => process.exit(code),
  });
  if (worker === undefined) {
    console.log(`a worker already answers on ${paths.socket}`);
    process.exit(0);
  }
  process.on("SIGTERM", () => worker.stop(0));
  // The readiness line is for a program reading this stdout through a pipe. In production the
  // worker runs in an hc terminal, where each start (and every restart) would only pile up lines.
  if (!process.stdout.isTTY) console.log(`READY ${paths.socket}`);
};

const [command, ...rest] = process.argv.slice(2);
try {
  if (command === "call") await call();
  else if (command === "serve") await serve(rest);
  else if (command === "pty") process.exit(await runPty(rest));
  else usage();
} catch (error) {
  if (!(error instanceof UnsafeStateRootError)) throw error;
  console.error(error.message);
  process.exit(78);
}
