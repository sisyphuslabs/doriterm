// A herdr-bunshin machine handle in the unified dialect (#24, section 4): every file call under
// `files`, `spawn` that also takes an argv, and the frequent wrong guesses refused.
import { BOX_NAMESPACE_GUESSES, boxGuesses, FILES_GUESSES } from "../dialect/box-names.ts";
import { applyEdits, editsOf, type Edit } from "../dialect/edits.ts";
import {
  DELETE_SCRIPT,
  deleted,
  entriesOf,
  LIST_SCRIPT,
  type FileEntry,
} from "../dialect/posix-files.ts";
import { farPath } from "../dialect/far-path.ts";
import { checkOptions, defineGuesses } from "../dialect/refusals.ts";
import type { SpawnOptions } from "./command-types.ts";
import { fail } from "./errors.ts";
import { commandLine } from "./exec.ts";
import type { ReadHandle, ReadOptions } from "./files.ts";
import type { MachineCalls } from "./machine.ts";

export type FileWritten = { readonly path: string; readonly bytes: number };
export type ReadRange = {
  readonly startLine?: number;
  readonly endLine?: number;
  readonly limitBytes?: number;
};

const CAN = "exec, spawn, files.*, withTask, step, message, tool, invoke, withToken, restartAgent";

// A line keeps its newline; the last line may have none.
const LINES = /[^\n]*\n|[^\n]+$/g;

const lineOf = (name: string, value: number | undefined, fallback: number): number => {
  if (value === undefined) return fallback;
  if (Number.isSafeInteger(value) && value >= 1) return value;
  throw fail("usage", "bad_range", `${name} must be a whole number from 1`, `got ${value}`);
};

type FileOps = MachineCalls["fileOps"];

const filesOf = (ops: FileOps, exec: MachineCalls["exec"]) => {
  const files = {
    /** The whole file as text, or the lines startLine..endLine (1-based, inclusive). */
    read: async (path: string, range?: ReadRange): Promise<string> => {
      checkOptions(fail, "files.read", range, ["startLine", "endLine", "limitBytes"]);
      const from = lineOf("startLine", range?.startLine, 1);
      const to = lineOf("endLine", range?.endLine, Number.POSITIVE_INFINITY);
      if (to < from) {
        throw fail(
          "usage",
          "bad_range",
          `endLine ${to} is before startLine ${from}`,
          "pass startLine <= endLine",
        );
      }
      const limit = range?.limitBytes === undefined ? {} : { limitBytes: range.limitBytes };
      const text = await ops.readText(farPath(fail, path), limit);
      if (range?.startLine === undefined && range?.endLine === undefined) return text;
      return (text.match(LINES) ?? []).slice(from - 1, to).join("");
    },
    readBytes: async (path: string, options?: ReadOptions) =>
      ops.readBytes(farPath(fail, path), options),
    readHandle: async (path: string, options?: ReadOptions) =>
      ops.readHandle(farPath(fail, path), options),
    /** Replaces the file; missing parent folders are created. */
    write: async (
      path: string,
      content: string | Uint8Array | ReadHandle,
    ): Promise<FileWritten> => {
      const done = await ops.write(farPath(fail, path), content, { createParentDirs: true });
      return { path: done.path, bytes: done.bytesWritten };
    },
    /** Each oldText must occur exactly once unless replaceAll is true. All edits apply or none. */
    edit: async (path: string, given: Edit | readonly Edit[]): Promise<FileWritten> => {
      const edits = editsOf(fail, given);
      const after = applyEdits(fail, path, await ops.readText(farPath(fail, path)), edits);
      const done = await ops.write(path, after);
      return { path: done.path, bytes: done.bytesWritten };
    },
    list: async (path: string): Promise<readonly FileEntry[]> =>
      entriesOf(fail, path, await exec(["sh", "-c", LIST_SCRIPT, "sh", farPath(fail, path)])),
    delete: async (path: string, options?: { readonly recursive?: boolean }): Promise<void> => {
      farPath(fail, path);
      checkOptions(fail, "files.delete", options, ["recursive"]);
      const recursive = options?.recursive === true;
      const ran = await exec(["sh", "-c", DELETE_SCRIPT, "sh", path, recursive ? "r" : ""]);
      deleted(fail, path, ran, recursive);
    },
    glob: async (pattern: string, options?: Parameters<FileOps["glob"]>[1]) =>
      ops.glob(farPath(fail, pattern), options),
    grep: async (path: string, pattern: string, options?: Parameters<FileOps["grep"]>[2]) =>
      ops.grep(farPath(fail, path), pattern, options),
  };
  return defineGuesses(files, "m.files", FILES_GUESSES, fail);
};

/** `calls` as a handle of the unified dialect. */
export const dialectMachine = <M extends MachineCalls>(calls: M) => {
  const { fileOps, ...own } = calls;
  const handle = {
    ...own,
    files: filesOf(fileOps, calls.exec),
    /** Starts the command and returns its handle at once; an argv is quoted word by word. */
    spawn: (command: string | readonly string[], options: SpawnOptions = {}) => {
      checkOptions(fail, "spawn", options, ["cwd"]);
      return calls.spawn(commandLine(command), options);
    },
  };
  return defineGuesses(handle, "m", boxGuesses(CAN), fail, BOX_NAMESPACE_GUESSES);
};
