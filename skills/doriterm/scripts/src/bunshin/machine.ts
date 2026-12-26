import { rawOf } from "../json.ts";
import { isServedAnywhere, isServedOn, refusalOf } from "./catalog.ts";
import {
  CapabilityUnavailableError,
  direct,
  fail,
  session,
  TaskContextRequiredError,
} from "./errors.ts";
import {
  globResultOf,
  grepResultOf,
  invokeAnswer,
  messageResultOf,
  processInfoOf,
  restartResultOf,
  shellResultOf,
} from "./executor-results.ts";
import { routed, type Executor } from "./executor.ts";
import { message, processInfo } from "./extras.ts";
import { invokeCall, isCapability } from "./invoke.ts";
import { machineFiles } from "./machine-files.ts";
import type { MachineRow } from "./machine-row.ts";
import { abortReason, scriptsOn, type Remote } from "./remote.ts";
import { glob, grep, type SearchOptions } from "../dialect/search.ts";
import { shellArgs } from "./shell-args.ts";
import { runShell } from "./shell.ts";
import { applyEdits, type Edit } from "../dialect/edits.ts";
import { dialectMachine } from "./dialect-machine.ts";
import { execResultOf, shellRequest, type ExecOptions } from "./exec.ts";
import { onCallerSide } from "./capability-scope.ts";
import {
  TaskContext,
  type MachineTaskOptions,
  type ReplayJournalEntry,
  type StepFn,
} from "./task-context.ts";
import { featuresOf, handleAddress, machineTerminals } from "./machine-terminals.ts";
import { notOnTask, taskCalls } from "./task-machine.ts";

export { CAPABILITIES } from "./invoke.ts";
export type { MachineRow } from "./machine-row.ts";

const unknownOp = (name: string): Promise<never> => Promise.reject(refusalOf(name));

const noExecutor = (name: string): CapabilityUnavailableError =>
  direct(
    new CapabilityUnavailableError(
      name,
      "it needs the executor, which runs only where Bun 1.5 or newer is installed",
    ),
  );

const baseMachine = (remote: Remote, row: MachineRow, now: () => number, executor: Executor) => {
  const { signal } = remote;
  // A machine bound to an aborted signal refuses a new call as bunshin's invoke does.
  const on = <T>(operation: string, work: () => Promise<T>): Promise<T> =>
    signal?.aborted === true
      ? Promise.reject(abortReason(signal))
      : session(operation, row.alias, work);
  const address = handleAddress(remote.on);
  const via = <T>(
    op: string,
    args: unknown,
    parse: (value: unknown) => T,
    local: () => Promise<T>,
  ) =>
    routed(
      executor,
      remote,
      row.id,
      { op, args: address.toWire(args), parse: (value) => parse(address.fromWire(value)) },
      local,
    );
  const terminals = machineTerminals(remote, row, now, executor, on);
  const restartAgent = (args: { readonly reason?: string } = {}) =>
    on("restartAgent", () =>
      via("agent.restart", args, restartResultOf, () =>
        Promise.reject(noExecutor("agent.restart")),
      ),
    );
  const invoke = (capability: string, given?: unknown): Promise<unknown> => {
    if (!isServedAnywhere(capability)) return unknownOp(capability);
    if (capability === "agent.restart") return restartAgent(rawOf(given));
    const answer = invokeAnswer(capability, given);
    return on(`invoke ${capability}`, () =>
      via(capability, given, answer, async () => {
        if (!isCapability(capability)) throw noExecutor(capability);
        return answer(await invokeCall(remote, capability, given, terminals.callerTools, now));
      }),
    );
  };
  const files = machineFiles(remote, row, executor, on);
  const served = (capability: string): boolean => isServedOn(executor.serves(row.id), capability);
  return {
    ...row,
    protocolFeatures: featuresOf(executor, row),
    ...terminals.tools,
    exec: async (command: string | readonly string[], options?: ExecOptions) => {
      const asked = shellRequest(command, options);
      // bunshin's shell op carries no stdin: a run that needs one takes the caller side.
      if (options?.stdin !== undefined) {
        const { stdin } = options;
        return on("exec", () =>
          onCallerSide(remote, "exec", async () =>
            execResultOf(await runShell(remote, asked, { stdin }, now)),
          ),
        );
      }
      return on("exec", () =>
        via(
          "shell",
          shellArgs(asked),
          (value) => execResultOf(shellResultOf(value)),
          async () => execResultOf(await runShell(remote, asked, {}, now)),
        ),
      );
    },
    spawn: terminals.spawn,
    fileOps: {
      ...files,
      edit: async (path: string, edits: readonly Edit[]) =>
        files.write(path, applyEdits(fail, path, await files.readText(path), edits)),
      glob: (pattern: string, options?: SearchOptions) =>
        on("files.glob", () =>
          via("fs.glob", { pattern, ...options }, globResultOf, () =>
            glob(fail, scriptsOn(remote), pattern, options),
          ),
        ),
      grep: (path: string, pattern: string, options?: SearchOptions) =>
        on("files.grep", () =>
          via("fs.grep", { path, pattern, ...options }, grepResultOf, () =>
            grep(fail, scriptsOn(remote), path, pattern, options),
          ),
        ),
    },
    message: (topic: string, body: unknown) =>
      on("message", () =>
        via("mesh.message", { topic, body }, messageResultOf, () =>
          message(remote, topic, body, now),
        ),
      ),
    processInfo: (args: { readonly pid?: number; readonly handleId?: string } = {}) =>
      on("processInfo", () =>
        via("process.info", args, processInfoOf, () => processInfo(remote, args, now)),
      ),
    restartAgent,
    invoke,
    tool: (capability: string) =>
      served(capability) ? (args?: unknown) => invoke(capability, args) : undefined,
  };
};

/** A machine's own calls; the dialect builds `files` from `fileOps`. */
export type MachineCalls = ReturnType<typeof baseMachine>;

type Base = ReturnType<typeof dialectMachine<MachineCalls>>;

export type TaskScopedMachine = Base & {
  withToken(token: string): TaskScopedMachine;
  withTask(taskId: string, options?: MachineTaskOptions): TaskScopedMachine;
  step<Result>(name: string, fn: StepFn<Result>): Promise<Result>;
  taskJournal(): readonly ReplayJournalEntry[];
};

export type StandaloneMachine = Base & {
  withToken(token: string): StandaloneMachine;
  withTask(taskId: string, options?: MachineTaskOptions): TaskScopedMachine;
  step(name: string, work: () => unknown): Promise<never>;
  taskJournal(): never;
};

const refuse = (name: string) => (): Promise<never> => Promise.reject(notOnTask(name));

const TERMINAL_OPS = new Set(["exec_command", "write_stdin", "wait_for_command", "kill_terminal"]);

const taskScoped = (
  remote: Remote,
  row: MachineRow,
  now: () => number,
  executor: Executor,
  context: TaskContext,
): TaskScopedMachine => {
  const calls = taskCalls({ remote, machineId: row.id, alias: row.alias, executor, context });
  const invoke = (capability: string, given?: unknown): Promise<unknown> => {
    if (!isServedAnywhere(capability)) return unknownOp(capability);
    if (TERMINAL_OPS.has(capability)) return refuse(capability)();
    return calls.invokeServed(capability, given);
  };
  const base = baseMachine(remote, row, now, executor);
  return dialectMachine({
    ...base,
    ...calls,
    fileOps: {
      ...base.fileOps,
      ...calls.fileOps,
    },
    spawn: refuse("spawn"),
    exec_command: refuse("exec_command"),
    write_stdin: refuse("write_stdin"),
    wait_for_command: refuse("wait_for_command"),
    kill_terminal: refuse("kill_terminal"),
    invoke,
    tool: (capability: string) =>
      isServedAnywhere(capability) ? (args?: unknown) => invoke(capability, args) : undefined,
    // bunshin's task proxy keeps its task context under a new token (machine-proxy.ts).
    withToken: (token: string) =>
      taskScoped({ ...remote, capabilityToken: token }, row, now, executor, context),
    withTask: (taskId: string, options?: MachineTaskOptions) =>
      taskScoped(remote, row, now, executor, new TaskContext(taskId, options)),
  });
};

// bunshin's fanout hands its callback the machine bound to the target's abort signal (its `Dc`).
const binders = new WeakMap<StandaloneMachine, (signal: AbortSignal) => StandaloneMachine>();

export const bindToSignal = (machine: StandaloneMachine, signal: AbortSignal): StandaloneMachine =>
  binders.get(machine)?.(signal) ?? machine;

export const standalone = (
  remote: Remote,
  row: MachineRow,
  now: () => number,
  executor: Executor,
): StandaloneMachine => {
  const self = dialectMachine({
    ...baseMachine(remote, row, now, executor),
    withToken: (token: string): StandaloneMachine =>
      standalone({ ...remote, capabilityToken: token }, row, now, executor),
    withTask: (taskId: string, options?: MachineTaskOptions): TaskScopedMachine => {
      if (!executor.serves(row.id)) throw noExecutor("withTask");
      return taskScoped(remote, row, now, executor, new TaskContext(taskId, options));
    },
    step: (): Promise<never> => Promise.reject(new TaskContextRequiredError()),
    taskJournal: (): never => {
      throw new TaskContextRequiredError();
    },
  });
  binders.set(self, (signal) => standalone({ ...remote, signal }, row, now, executor));
  return self;
};
