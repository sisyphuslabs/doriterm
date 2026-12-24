import { count, flag, isRaw, rawOf, text, type Raw } from "../json.ts";
import { CapabilityUnavailableError, fail } from "./errors.ts";
import { execCommand } from "./exec-command.ts";
import { message, processInfo } from "./extras.ts";
import { edit, editText, write } from "./files.ts";
import { GLOB_LIMIT, GREP_LIMIT, limitArg, LIST_LIMIT } from "./fs-args.ts";
import { listDir, stat } from "./fs-info.ts";
import { fsRead } from "./fs-read.ts";
import { scriptsOn, type Remote } from "./remote.ts";
import { editsOf } from "../dialect/edits.ts";
import { glob, grep } from "../dialect/search.ts";
import { runShell } from "./shell.ts";

export const CAPABILITIES = [
  "echo",
  "shell",
  "exec.command",
  "fs.read",
  "fs.write",
  "fs.edit",
  "fs.glob",
  "fs.grep",
  "fs.stat",
  "fs.list",
  "process.info",
  "mesh.message",
  "exec_command",
  "write_stdin",
  "wait_for_command",
  "kill_terminal",
] as const;

export type Capability = (typeof CAPABILITIES)[number];
type TerminalCapability = "exec_command" | "write_stdin" | "wait_for_command" | "kill_terminal";
export type TerminalCalls = Readonly<Record<TerminalCapability, (args: Raw) => Promise<unknown>>>;

export const isCapability = (name: string): name is Capability =>
  CAPABILITIES.some((known) => known === name);

export const need = (args: Raw, key: string): string => {
  const value = text(args, key);
  if (value === undefined) throw new Error(`missing argument '${key}'`);
  return value;
};

const envOf = (args: Raw): { readonly env?: Readonly<Record<string, string>> } => {
  const given = args["env"];
  if (given === undefined) return {};
  const entries = Object.entries(rawOf(given));
  if (!isRaw(given) || entries.some(([, value]) => typeof value !== "string")) {
    throw new Error("argument 'env' must map names to strings");
  }
  return { env: Object.fromEntries(entries.map(([key, value]) => [key, String(value)])) };
};

const cwdOf = (args: Raw): { readonly cwd?: string } => {
  const cwd = text(args, "cwd");
  return cwd === undefined ? {} : { cwd };
};

const timeoutOf = (args: Raw): { readonly timeoutMs?: number } => {
  const timeoutMs = count(args, "timeoutMs");
  return timeoutMs === undefined ? {} : { timeoutMs };
};

// An artifact lives in the executor's store, so what reads or writes one needs the executor.
const needsExecutor = (operation: string): CapabilityUnavailableError =>
  new CapabilityUnavailableError(
    operation,
    "it needs the executor's artifact store, which runs only where Bun 1.5 or newer is installed",
  );

// bunshin's fs.write wire: base64 `bytes`, or an artifact reference the executor resolves.
const fsWrite = (remote: Remote, args: Raw) => {
  if (args["artifact"] !== undefined) throw needsExecutor("fs.write artifact");
  const bytes = new Uint8Array(Buffer.from(need(args, "bytes"), "base64"));
  return write(remote, need(args, "path"), bytes, {
    createParentDirs: flag(args, "create_parent_dirs"),
  });
};

/** `given` is the call's arguments as sent: echo answers them as they are, as bunshin's does. */
export const invokeCall = (
  remote: Remote,
  capability: Capability,
  given: unknown,
  terminals: TerminalCalls,
  now: () => number,
): Promise<unknown> => {
  const args = rawOf(given);
  const calls: Readonly<Record<Capability, () => Promise<unknown>>> = {
    echo: () => Promise.resolve(given),
    // A run past its limit is a result, so what it printed crosses the wire (shellAnswer).
    shell: () =>
      runShell(
        remote,
        need(args, "command"),
        { ...cwdOf(args), ...envOf(args), ...timeoutOf(args) },
        now,
      ),
    "exec.command": () => execCommand(remote, args, now),
    "fs.read": () => fsRead(remote, args),
    "fs.write": () => fsWrite(remote, args),
    "fs.edit": async () =>
      args["edits"] === undefined
        ? edit(remote, need(args, "path"), {
            exact: need(args, "exact"),
            replacement: need(args, "replacement"),
          })
        : editText(remote, need(args, "path"), editsOf(fail, args["edits"])),
    "fs.glob": () =>
      glob(fail, scriptsOn(remote), need(args, "pattern"), {
        limit: limitArg(args, GLOB_LIMIT),
      }),
    "fs.grep": () =>
      grep(fail, scriptsOn(remote), need(args, "path"), need(args, "pattern"), {
        limit: limitArg(args, GREP_LIMIT),
      }),
    "fs.stat": async () => {
      const { path, kind, sizeBytes, readonly } = await stat(remote, need(args, "path"));
      return { path, kind, sizeBytes, readonly };
    },
    "fs.list": () => listDir(remote, need(args, "path"), { limit: limitArg(args, LIST_LIMIT) }),
    "process.info": () =>
      processInfo(remote, { pid: count(args, "pid"), handleId: text(args, "handleId") }, now),
    "mesh.message": () => message(remote, text(args, "topic") ?? "", args["body"], now),
    exec_command: () => terminals.exec_command(args),
    write_stdin: () => terminals.write_stdin(args),
    wait_for_command: () => terminals.wait_for_command(args),
    kill_terminal: () => terminals.kill_terminal(args),
  };
  return calls[capability]();
};
