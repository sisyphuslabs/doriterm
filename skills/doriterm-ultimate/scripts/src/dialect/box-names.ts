// The names section 7 of the unified dialect (#24) refuses on a machine handle and on its `files`,
// with the call to make instead. A machine has no lifecycle, so lifecycle guesses are `unsupported`.
import type { Fail } from "./kinds.ts";
import { defineGuesses, type Guesses } from "./refusals.ts";

export const EXEC_OPTIONS = ["cwd", "env", "stdin", "timeoutSeconds"] as const;

export type ExecOptions = {
  readonly cwd?: string;
  readonly env?: Readonly<Record<string, string>>;
  readonly stdin?: string;
  readonly timeoutSeconds?: number;
};

export type ExecResult = {
  /** undefined when the command was ended by a signal or did not end in time. */
  readonly exitCode: number | undefined;
  readonly signal: number | undefined;
  readonly stdout: string;
  readonly stderr: string;
  readonly timedOut: boolean;
  readonly truncated: boolean;
  readonly elapsedMs: number;
};

/** `exec` refuses these on purpose: what they ask for is another call. */
export const EXEC_INSTEAD = {
  background: "box.spawn(command): it starts the command and returns at once",
  detached: "box.spawn(command): it starts the command and returns at once",
};

export const boxGuesses = (can: string): Guesses => {
  const noLifecycle = {
    kind: "unsupported" as const,
    hint: `a machine has no lifecycle; it can ${can}`,
  };
  return {
    run: { hint: "box.exec(command)" },
    shell: { hint: "box.exec(command)" },
    execFile: { hint: "box.exec([program, ...args])" },
    commands: { hint: "box.exec(command)" },
    readFile: { hint: "box.files.read(path)" },
    fs: { hint: "box.files.read(path) and the other box.files.* calls" },
    writeFile: { hint: "box.files.write(path, content)" },
    editFile: { hint: "box.files.edit(path, { oldText, newText })" },
    rm: { hint: "box.files.delete(path)" },
    suspend: noLifecycle,
    halt: noLifecycle,
    destroy: noLifecycle,
    kill: noLifecycle,
    remove: noLifecycle,
    terminate: noLifecycle,
    clone: noLifecycle,
    start: noLifecycle,
  };
};

export const BOX_NAMESPACE_GUESSES = ["commands", "fs"];

export const FILES_GUESSES: Guesses = {
  remove: { hint: "box.files.delete(path)" },
  rm: { hint: "box.files.delete(path)" },
  makeDir: { hint: "box.files.write(path, content) creates missing parent folders" },
};

/** On a client: the registry lives under `machines`. */
export const CLIENT_GUESSES: Guesses = {
  create: {
    hint: "x.machines.list() and x.machines.get(name); dt.machines.add(...) registers one",
  },
  list: { hint: "x.machines.list()" },
  get: { hint: "x.machines.get(name)" },
  getMachine: { hint: "x.machines.get(name)" },
  listMachines: { hint: "x.machines.list()" },
};

/** On `dt.hc`, the raw hc client: running a command is a machine's call. */
export const HC_GUESSES: Guesses = Object.fromEntries(
  ["exec", "run", "shell"].map((name) => [
    name,
    {
      hint: "box.exec(command) on const box = await dt.machines.get(name); dt.hc is the raw hc client",
    },
  ]),
);

/** `machines.get(...)` gives a promise; a machine call on it before `await` names the fix. */
export const awaitFirst = <T extends object>(pending: Promise<T>, fail: Fail): Promise<T> =>
  defineGuesses(
    pending,
    "a pending machine",
    Object.fromEntries(
      ["exec", "spawn", "files"].map((name) => [
        name,
        { hint: `await x.machines.get(name) first, then call ${name} on the machine it gives` },
      ]),
    ),
    fail,
    ["files"],
  );
