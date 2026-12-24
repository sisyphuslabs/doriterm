import type { Edit } from "../dialect/edits.ts";
import { toBase64 } from "../json.ts";
import { CapabilityUnavailableError, direct, session } from "./errors.ts";
import {
  globResultOf,
  grepResultOf,
  invokeAnswer,
  messageResultOf,
  processInfoOf,
  readBytesOf,
  restartResultOf,
  shellResultOf,
  writeResultOf,
} from "./executor-results.ts";
import type { Executor } from "./executor.ts";
import { READ_LIMIT } from "./fs-args.ts";
import { handleAddress } from "./machine-terminals.ts";
import { textOf, type ReadHandle, type ReadOptions } from "./files.ts";
import { abortReason, type Remote } from "./remote.ts";
import { shellArgs } from "./shell-args.ts";
import { execResultOf, shellRequest, type ExecOptions } from "./exec.ts";
import type { ReplayJournalEntry, StepFn, TaskContext } from "./task-context.ts";

// A task-scoped machine sends every op to the executor with the context's wire ordinal, so the
// executor's ledger can answer a repeated call from what it stored.

// The ledger keeps a read's whole answer, so the executor's fs.read has a lower limit than a read
// outside a task.
const { max: MOST_READ } = READ_LIMIT;
const READ_OUTSIDE =
  "a task reads at most 10 MiB of a file: read it on the machine without withTask";
// hc carries at most 8 MB of stdin; the request line around the bytes needs room too.
const EXEC_INPUT_BYTES = 8 * 1024 * 1024 - 64 * 1024;

export const notOnTask = (name: string): CapabilityUnavailableError =>
  direct(
    new CapabilityUnavailableError(
      name,
      "a task-scoped machine sends every op to its executor, which does not carry this one yet",
    ),
  );

const handleOf = (bytes: Uint8Array): ReadHandle => ({
  sha256: new Bun.CryptoHasher("sha256").update(bytes).digest("hex"),
  size: bytes.length,
  fetch: () => new Blob([bytes]).stream(),
});

const bytesOf = async (content: string | Uint8Array | ReadHandle): Promise<Uint8Array> => {
  if (typeof content === "string") return new TextEncoder().encode(content);
  if ("fetch" in content) return new Uint8Array(await new Response(content.fetch()).arrayBuffer());
  return content;
};

export type TaskBinding = {
  readonly remote: Remote;
  readonly machineId: string;
  readonly alias: string;
  readonly executor: Executor;
  readonly context: TaskContext;
};

export const taskCalls = (binding: TaskBinding) => {
  const { remote, machineId, alias, executor, context } = binding;
  const address = handleAddress(remote.on);
  const call = <T>(operation: string, op: string, args: unknown, parse: (value: unknown) => T) =>
    remote.signal?.aborted === true
      ? Promise.reject(abortReason(remote.signal))
      : session(operation, alias, async () =>
          parse(
            await executor.invoke(remote, machineId, op, address.toWire(args), {
              taskId: context.taskId,
              opSeq: context.nextWireOpSeq(),
            }),
          ),
        );
  const read = <T>(
    operation: string,
    path: string,
    options: ReadOptions | undefined,
    as: (bytes: Uint8Array) => T,
  ) => {
    const limit = Math.min(options?.limitBytes ?? MOST_READ, MOST_READ);
    return call(
      operation,
      "fs.read",
      {
        path,
        ...(options?.limitBytes === undefined ? {} : { limit_bytes: limit }),
        offload: "never",
      },
      (value) => as(readBytesOf(value, path, limit, limit < MOST_READ ? undefined : READ_OUTSIDE)),
    );
  };
  return {
    exec: async (command: string | readonly string[], options?: ExecOptions) => {
      const asked = shellRequest(command, options);
      if (options?.stdin !== undefined) throw notOnTask("exec with stdin");
      return call("exec", "shell", shellArgs(asked), (value) => execResultOf(shellResultOf(value)));
    },
    fileOps: {
      readBytes: (path: string, options?: ReadOptions) =>
        read("files.readBytes", path, options, (bytes) => bytes),
      readText: (path: string, options?: ReadOptions) =>
        read("files.read", path, options, (bytes) => textOf(path, bytes)),
      readHandle: (path: string, options?: ReadOptions) =>
        read("files.readHandle", path, options, handleOf),
      write: async (
        path: string,
        content: string | Uint8Array | ReadHandle,
        options?: { readonly createParentDirs?: boolean },
      ) => {
        const bytes = toBase64(await bytesOf(content));
        if (bytes.length > EXEC_INPUT_BYTES) {
          throw notOnTask(`fs.write of ${Math.ceil((bytes.length * 3) / 4)} bytes`);
        }
        return call(
          "files.write",
          "fs.write",
          { path, bytes, create_parent_dirs: options?.createParentDirs === true },
          writeResultOf,
        );
      },
      // One op, so a re-driven task finds the edit in the ledger instead of making it again.
      edit: (path: string, edits: readonly Edit[]) =>
        call("files.edit", "fs.edit", { path, edits }, writeResultOf),
      glob: (pattern: string, options?: { readonly limit?: number }) =>
        call("files.glob", "fs.glob", { pattern, ...options }, globResultOf),
      grep: (path: string, pattern: string, options?: { readonly limit?: number }) =>
        call("files.grep", "fs.grep", { path, pattern, ...options }, grepResultOf),
    },
    message: (topic: string, body: unknown) =>
      call("message", "mesh.message", { topic, body }, messageResultOf),
    processInfo: (args: { readonly pid?: number; readonly handleId?: string } = {}) =>
      call("processInfo", "process.info", args, processInfoOf),
    restartAgent: (args: { readonly reason?: string } = {}) =>
      call("restartAgent", "agent.restart", args, restartResultOf),
    invokeServed: (capability: string, args: unknown) =>
      call(`invoke ${capability}`, capability, args, invokeAnswer(capability, args)),
    step: <Result>(name: string, fn: StepFn<Result>): Promise<Result> => context.runStep(name, fn),
    taskJournal: (): readonly ReplayJournalEntry[] => context.snapshot(),
  };
};
