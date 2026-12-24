import { applyEdits, editsOf, type Edit } from "./dialect/edits.ts";
import {
  DELETE_SCRIPT,
  deleted,
  entriesOf,
  LIST_SCRIPT,
  RANGE_SCRIPT,
  STATE_SCRIPT,
  stampAfter,
  stateOf,
  type FileEntry,
  type FileState,
} from "./dialect/posix-files.ts";
import { farPath } from "./dialect/far-path.ts";
import { checkOptions } from "./dialect/refusals.ts";
import {
  glob,
  grep,
  type Globbed,
  type Grepped,
  type RunScript,
  type SearchOptions,
} from "./dialect/search.ts";
import { DoritermError, fail } from "./errors.ts";
import { compact, count, flag, rawOf, text, toBase64, type Raw } from "./json.ts";
import { EXEC_MAX_SECONDS, type Rpc } from "./rpc.ts";

export type { Edit } from "./dialect/edits.ts";
export type { FileEntry } from "./dialect/posix-files.ts";
export type { Globbed, GrepMatch, Grepped, SearchOptions } from "./dialect/search.ts";
export type FileWritten = { readonly path: string; readonly bytes: number };
export type LineRange = { readonly startLine?: number; readonly endLine?: number };

/** The `files` of a machine (#24, section 4). */
export type Files = {
  /** The whole file as text, or the lines startLine..endLine (1-based, inclusive). */
  read(path: string, range?: LineRange): Promise<string>;
  /** The whole file, read in ranges of one reply each. */
  readBytes(path: string): Promise<Uint8Array>;
  /** Replaces the file. Missing parent folders are created. */
  write(path: string, content: string | Uint8Array): Promise<FileWritten>;
  /** Each oldText must occur exactly once unless replaceAll is true. All edits apply or none. */
  edit(path: string, edits: Edit | readonly Edit[]): Promise<FileWritten>;
  list(path: string): Promise<readonly FileEntry[]>;
  delete(path: string, options?: { readonly recursive?: boolean }): Promise<void>;
  /** Sorted paths matching the pattern; one ending in a slash matches folders only. */
  glob(pattern: string, options?: SearchOptions): Promise<Globbed>;
  /** Lines matching an extended regex in a file or under a folder. */
  grep(path: string, pattern: string, options?: SearchOptions): Promise<Grepped>;
};

/** One reply of hc's file.read: the lines first..last of a file of `lines` lines. */
type FileSlice = {
  readonly text: string;
  readonly first: number;
  readonly last: number;
  readonly lines: number;
};

// hc keeps the first 8 MB of an exec reply's stdout; a cut reply shows how much one reply holds.
const REPLY_BYTES = 8 * 1024 * 1024;

const written = (value: unknown, path: string): FileWritten => {
  const raw = rawOf(value);
  return { path: text(raw, "path") ?? path, bytes: count(raw, "bytes") ?? 0 };
};

const lineNumber = (name: string, value: unknown): number | undefined => {
  if (value === undefined || (Number.isSafeInteger(value) && Number(value) >= 1)) {
    return value === undefined ? undefined : Number(value);
  }
  throw fail(
    "usage",
    "bad_range",
    `${name} must be a whole number from 1`,
    `got ${JSON.stringify(value)}`,
  );
};

/**
 * A file's bytes in ranges of one exec reply each, handed to `take` in order: what readBytes and
 * files.fetch share. `read` fails with file_changed unless exactly its `size` bytes came, all from the file `state` saw.
 */
export const rangeReader = (rpc: Rpc, on: Raw) => {
  const exec = async (argv: readonly string[]) => {
    const raw = rawOf(await rpc("machine.exec", { argv, ...on }));
    return { raw, exitCode: count(raw, "code") };
  };
  const decode = (raw: Raw, key: string) => Buffer.from(text(raw, key) ?? "", "base64");
  return {
    state: async (path: string): Promise<FileState> => {
      const { raw, exitCode } = await exec(["sh", "-c", STATE_SCRIPT, "sh", farPath(fail, path)]);
      const stdout = decode(raw, "stdout").toString();
      return stateOf(fail, path, { exitCode, stdout, stderr: decode(raw, "stderr").toString() });
    },
    read: async (
      path: string,
      { size, stamp }: FileState,
      take: (part: Buffer) => void | Promise<void>,
    ): Promise<void> => {
      let got = 0;
      let after: string;
      for (let ask = REPLY_BYTES; ;) {
        const argv = ["sh", "-c", RANGE_SCRIPT, "sh", path, String(got + 1), String(ask)];
        const { raw, exitCode } = await exec(argv);
        const part = decode(raw, "stdout");
        if (exitCode !== 0) {
          const said = decode(raw, "stderr").toString().trim();
          throw fail(
            "failed",
            "read_failed",
            `${path}: ${said || `exit ${exitCode ?? "by signal"}`}`,
            "the message is what the machine said; check the path's permissions",
          );
        }
        await take(part);
        after = stampAfter(decode(raw, "stderr").toString());
        got += part.length;
        if (flag(raw, "truncated") && part.length > 0) ask = part.length;
        else if (part.length < ask) break;
      }
      if (got !== size || after !== stamp) {
        const how = got === size ? "" : `: ${got} bytes came of the ${size} it held`;
        throw new DoritermError(
          "file_changed",
          `${path} changed while it was read${how}`,
          "read it again once nothing writes to it",
        );
      }
    },
  };
};

/** The file calls of one machine; `on` is `{}` here or `{ on: name }` elsewhere. */
export const fileCalls = (rpc: Rpc, on: Raw): Files => {
  const slice = async (path: string, offset?: number, limit?: number): Promise<FileSlice> => {
    const raw = rawOf(await rpc("file.read", compact({ path, ...on, offset, limit })));
    return {
      text: text(raw, "text") ?? "",
      first: count(raw, "first") ?? 0,
      last: count(raw, "last") ?? 0,
      lines: count(raw, "lines") ?? 0,
    };
  };
  // undefined: the file's line count moved between replies.
  const readOnce = async (path: string, from: number, to?: number) => {
    const parts: string[] = [];
    let total: number | undefined;
    for (let offset = from; ;) {
      const part = await slice(path, offset, to === undefined ? undefined : to - offset + 1);
      total ??= part.lines;
      if (part.lines !== total) return undefined;
      parts.push(part.text);
      if (part.last >= Math.min(to ?? part.lines, part.lines)) return parts.join("");
      if (part.last < offset) {
        throw new DoritermError(
          "too_large",
          `${path}: line ${offset} of ${part.lines} does not fit one file.read reply`,
          "read the file in ranges with files.read(path, { startLine, endLine })",
        );
      }
      offset = part.last + 1;
    }
  };
  const read: Files["read"] = async (path, range) => {
    checkOptions(fail, "files.read", range, ["startLine", "endLine"]);
    const from = lineNumber("startLine", range?.startLine) ?? 1;
    const to = lineNumber("endLine", range?.endLine);
    if (to !== undefined && to < from) {
      throw fail(
        "usage",
        "bad_range",
        `endLine ${to} is before startLine ${from}`,
        "pass startLine <= endLine",
      );
    }
    farPath(fail, path);
    const whole = (await readOnce(path, from, to)) ?? (await readOnce(path, from, to));
    if (whole !== undefined) return whole;
    throw new DoritermError(
      "file_changed",
      `${path} changed while it was read, twice; its line count moved between replies`,
      "read it again once nothing writes to it",
    );
  };
  const exec = async (argv: readonly string[]) => {
    const raw = rawOf(await rpc("machine.exec", { argv, ...on }));
    return { raw, exitCode: count(raw, "code") };
  };
  const posix = async (script: string, args: readonly string[]) => {
    const { raw, exitCode } = await exec(["sh", "-c", script, "sh", ...args]);
    const decode = (key: string) => Buffer.from(text(raw, key) ?? "", "base64").toString();
    const truncated = flag(raw, "truncated");
    return { exitCode, stdout: decode("stdout"), stderr: decode("stderr"), truncated };
  };
  const scripts: RunScript = async (script) => {
    const raw = rawOf(
      await rpc("machine.exec", { line: script, ...on, timeout: EXEC_MAX_SECONDS }),
    );
    const bytes = new Uint8Array(Buffer.from(text(raw, "stdout") ?? "", "base64"));
    return {
      code: count(raw, "code"),
      bytes,
      stdout: new TextDecoder().decode(bytes),
      stderr: Buffer.from(text(raw, "stderr") ?? "", "base64").toString(),
      timedOut: flag(raw, "timed_out"),
      truncated: flag(raw, "truncated"),
      ms: count(raw, "ms") ?? 0,
    };
  };
  return {
    read,
    readBytes: async (path) => {
      const ranges = rangeReader(rpc, on);
      const parts: Buffer[] = [];
      await ranges.read(path, await ranges.state(path), (part) => void parts.push(part));
      return new Uint8Array(Buffer.concat(parts));
    },
    write: async (path, content) =>
      written(
        await rpc("file.write", { path: farPath(fail, path), ...on, data: toBase64(content) }),
        path,
      ),
    edit: async (path, given) => {
      farPath(fail, path);
      const edits = editsOf(fail, given);
      if (!edits.some((edit) => edit.replaceAll === true)) {
        const pairs = edits.map((edit) => ({ old: edit.oldText, new: edit.newText }));
        return written(await rpc("file.edit", { path, ...on, edits: pairs }), path);
      }
      // hc replaces each old text once; the whole file as read is the one old text that makes
      // every replacement at once, and hc refuses it if the file changed since.
      const before = await read(path);
      const after = applyEdits(fail, path, before, edits);
      return written(
        await rpc("file.edit", { path, ...on, edits: [{ old: before, new: after }] }),
        path,
      );
    },
    list: async (path) => entriesOf(fail, path, await posix(LIST_SCRIPT, [farPath(fail, path)])),
    delete: async (path, options) => {
      farPath(fail, path);
      checkOptions(fail, "files.delete", options, ["recursive"]);
      const recursive = options?.recursive === true;
      deleted(fail, path, await posix(DELETE_SCRIPT, [path, recursive ? "r" : ""]), recursive);
    },
    glob: async (pattern, options) => glob(fail, scripts, farPath(fail, pattern), options),
    grep: async (path, pattern, options) =>
      grep(fail, scripts, farPath(fail, path), pattern, options),
  };
};
