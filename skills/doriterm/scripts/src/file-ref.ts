// A file Doriterm left on another machine of the mesh instead of uploading it
// (sisyphuslabs/doriterm#3224): the app types `doriterm://file/<machine>/<abs path>?core=..&size=..
// &sha256=..&mtime=..` into the terminal, and an agent fetches it here, machine to machine over hc.
import { mkdirSync, renameSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { checkOptions } from "./dialect/refusals.ts";
import { fail } from "./errors.ts";
import { list, rawOf, text } from "./json.ts";
import { rangeReader } from "./machine-files.ts";
import type { Rpc } from "./rpc.ts";

export type FileRef = {
  /** The holding machine as the app named it: for people; `core` is what resolves. */
  readonly machine: string;
  /** Absolute, on the holding machine. */
  readonly path: string;
  /** The holding machine's permanent core id. */
  readonly core: string;
  readonly size: number;
  readonly sha256: string;
  /** When it was last changed, ms since the epoch, as the app saw it. */
  readonly mtime: number;
};

export type Fetched = { readonly path: string; readonly bytes: number; readonly sha256: string };

const TOKEN = /doriterm:\/\/file\/[^\s'"<>`]+/;
const SHA256 = /^[0-9a-f]{64}$/;

const whole = (value: string | null): number | undefined => {
  const number = Number(value ?? "");
  return value !== null && value !== "" && Number.isSafeInteger(number) && number >= 0
    ? number
    : undefined;
};

/** The first doriterm://file/ reference in `text`, or null when it holds none that is whole. */
export const parseRef = (given: string): FileRef | null => {
  const token = TOKEN.exec(given)?.[0];
  if (token === undefined) return null;
  const at = token.indexOf("?");
  const [where, query] = at === -1 ? [token, ""] : [token.slice(0, at), token.slice(at + 1)];
  const segments = where.slice("doriterm://file/".length).split("/");
  const params = new URLSearchParams(query);
  try {
    const machine = decodeURIComponent(segments[0] ?? "");
    const path = `/${segments.slice(1).map(decodeURIComponent).join("/")}`;
    const [core, sha256] = [params.get("core") ?? "", params.get("sha256") ?? ""];
    const [size, mtime] = [whole(params.get("size")), whole(params.get("mtime"))];
    if (machine === "" || path === "/" || core === "" || !SHA256.test(sha256)) return null;
    if (size === undefined || mtime === undefined) return null;
    return { machine, path, core, size, sha256, mtime };
  } catch {
    // A malformed %-escape: not a reference the app wrote.
    return null;
  }
};

const refOf = (given: string | FileRef): FileRef => {
  if (typeof given !== "string") return given;
  const ref = parseRef(given);
  if (ref !== null) return ref;
  throw fail(
    "usage",
    "bad_ref",
    "no doriterm://file/ reference with core, size, sha256 and mtime in the text given",
    "pass the token exactly as it was typed into the terminal, or the FileRef dt.files.parseRef returned",
  );
};

const changed = (ref: FileRef, holds: string) =>
  fail(
    "wrong_state",
    "file_changed",
    `${ref.machine}:${ref.path} is not the file that was pasted: it holds ${holds}; the reference says ${ref.size} bytes, sha256 ${ref.sha256}`,
    "it changed since; paste or drop it again",
  );

/** Hands each part to a hasher, and to `to.part` unless `to` is null; checks size and sha256. */
const receive = async (
  ref: FileRef,
  to: string | null,
  feed: (take: (part: Uint8Array) => Promise<void>) => Promise<void>,
): Promise<void> => {
  const hasher = new Bun.CryptoHasher("sha256");
  // A name of its own: another fetch may be writing the same file, and Bun writes over a longer
  // leftover without cutting it.
  const part = to === null ? null : join(dirname(to), `.${crypto.randomUUID()}.part`);
  if (part !== null) mkdirSync(dirname(part), { recursive: true });
  const writer = part === null ? null : Bun.file(part).writer();
  let bytes = 0;
  try {
    await feed(async (chunk) => {
      hasher.update(chunk);
      await writer?.write(chunk);
      bytes += chunk.length;
    });
    await writer?.end();
    const sha256 = hasher.digest("hex");
    if (bytes !== ref.size || sha256 !== ref.sha256) {
      throw changed(ref, `${bytes} bytes, sha256 ${sha256}`);
    }
    if (part !== null && to !== null) renameSync(part, to);
  } finally {
    if (part !== null) rmSync(part, { force: true });
  }
};

const localFeed =
  (path: string) =>
  async (take: (part: Uint8Array) => Promise<void>): Promise<void> => {
    for await (const chunk of Bun.file(path).stream()) await take(chunk);
  };

const alreadyThere = async (ref: FileRef, path: string): Promise<boolean> => {
  const file = Bun.file(path);
  if (!(await file.exists()) || file.size !== ref.size) return false;
  return receive(ref, null, localFeed(path)).then(
    () => true,
    () => false,
  );
};

export const fileRefApi = (rpc: Rpc) => ({
  parseRef,
  /**
   * The referenced file, on this machine: its own path when this core holds it, else read from the
   * holding machine over hc into `to` (default: a folder per sha256 under the temp dir). Size and
   * sha256 are checked before it is handed over; a file already at `to` with those is not read again.
   */
  fetch: async (given: string | FileRef, options: { readonly to?: string } = {}) => {
    checkOptions(fail, "files.fetch", options, ["to"]);
    const ref = refOf(given);
    const [status, listed] = await Promise.all([rpc("server.status"), rpc("machine.list")]);
    const local = text(rawOf(rawOf(status)["core"]), "id") === ref.core;
    const done = (path: string): Fetched => ({ path, bytes: ref.size, sha256: ref.sha256 });
    if (local && options.to === undefined) {
      await receive(ref, null, localFeed(ref.path));
      return done(ref.path);
    }
    const to =
      options.to ?? join(tmpdir(), "doriterm-files", ref.sha256.slice(0, 16), basename(ref.path));
    if (await alreadyThere(ref, to)) return done(to);
    if (local) {
      await receive(ref, to, localFeed(ref.path));
      return done(to);
    }
    const machine = list(rawOf(listed), "machines")
      .map(rawOf)
      .find((row) => text(row, "id") === ref.core);
    if (machine === undefined) {
      throw fail(
        "unreachable",
        "machine_unreachable",
        `${ref.machine} (core ${ref.core}) is not one of this core's machines`,
        "a reference resolves only on a machine of the same mesh; fetch it from one that lists it in dt.machines.list()",
      );
    }
    const ranges = rangeReader(rpc, { on: text(machine, "name") ?? "" });
    const state = await ranges.state(ref.path);
    if (state.size !== ref.size) throw changed(ref, `${state.size} bytes`);
    await receive(ref, to, (take) => ranges.read(ref.path, state, take));
    return done(to);
  },
});
