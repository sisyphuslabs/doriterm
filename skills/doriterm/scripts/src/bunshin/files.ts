import { applyEdits, type Edit } from "../dialect/edits.ts";
import { ComposedToolInputError, fail, ReadLimitError } from "./errors.ts";
import { stat } from "./fs-info.ts";
import { must, pathArg, run, type Remote } from "./remote.ts";

export type ReadOptions = { readonly limitBytes?: number };
export type ReadHandle = {
  readonly sha256: string;
  readonly size: number;
  fetch(): ReadableStream<Uint8Array>;
};

const CHUNK_MIB = 4;
const CHUNK = CHUNK_MIB * 1024 * 1024;
const DEFAULT_READ_LIMIT = 64 * 1024 * 1024;
// A core runs at most 16 execs at once; a read keeps most of them free for everyone else.
const CHUNKS_IN_FLIGHT = 4;
const MAX_LINKS = 40;

const lastLine = (stderr: string, fallback: string): string =>
  stderr.trim().split("\n").at(-1) || fallback;

// A file that reports size 0 can still hold bytes (Linux /proc): it is read in one piece.
const readUnsized = async (remote: Remote, path: string, limit: number): Promise<Uint8Array> => {
  const ran = await must(remote, `head -c ${limit + 1} < ${pathArg(path)}`);
  if (ran.bytes.length > limit) throw new ReadLimitError(path, limit);
  if (ran.truncated) throw new Error(`${path} reports no size and holds more than hc returns`);
  return ran.bytes;
};

export const readBytes = async (
  remote: Remote,
  path: string,
  options: ReadOptions = {},
): Promise<Uint8Array> => {
  const { sizeBytes: size, kind } = await stat(remote, path, { follow: true });
  if (kind === "directory")
    throw new Error(`EISDIR: illegal operation on a directory, read '${path}'`);
  const limit = options.limitBytes ?? DEFAULT_READ_LIMIT;
  if (size > limit) throw new ReadLimitError(path, limit);
  if (size === 0) return readUnsized(remote, path, limit);
  const chunks: Uint8Array[] = [];
  const total = Math.ceil(size / CHUNK);
  for (let start = 0; start < total; start += CHUNKS_IN_FLIGHT) {
    const batch = await Promise.all(
      Array.from({ length: Math.min(CHUNKS_IN_FLIGHT, total - start) }, (_, offset) =>
        must(
          remote,
          `dd if=${pathArg(path)} bs=1048576 skip=${(start + offset) * CHUNK_MIB} count=${CHUNK_MIB} 2>/dev/null`,
        ),
      ),
    );
    chunks.push(...batch.map((chunk) => chunk.bytes));
  }
  const bytes = Buffer.concat(chunks);
  if (bytes.length !== size)
    throw new Error(`read ${bytes.length} of ${size} bytes: the file changed while it was read`);
  return new Uint8Array(bytes);
};

// A byte order mark stays, as in hc's own file.read: what is read and written back is the same file.
const UTF8_STRICT = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

const notText = (what: string): Error =>
  fail("usage", "not_text", what, "use m.files.readBytes(path) for binary files");

/** A file's text, or a refusal: bytes that are no text never come back as changed ones. */
export const textOf = (path: string, bytes: Uint8Array): string => {
  if (bytes.includes(0)) throw notText(`${path} is binary (contains NUL byte)`);
  try {
    return UTF8_STRICT.decode(bytes);
  } catch {
    throw notText(`${path} is not valid UTF-8 text`);
  }
};

export const readText = async (
  remote: Remote,
  path: string,
  options?: ReadOptions,
): Promise<string> => textOf(path, await readBytes(remote, path, options));

export const readHandle = async (
  remote: Remote,
  path: string,
  options?: ReadOptions,
): Promise<ReadHandle> => {
  const bytes = await readBytes(remote, path, options);
  return {
    sha256: new Bun.CryptoHasher("sha256").update(bytes).digest("hex"),
    size: bytes.length,
    fetch: () => new Blob([bytes]).stream(),
  };
};

export const isHandle = (content: string | Uint8Array | ReadHandle): content is ReadHandle =>
  typeof content === "object" && "fetch" in content;

export const bytesOf = async (content: string | Uint8Array | ReadHandle): Promise<Uint8Array> => {
  if (typeof content === "string") return new TextEncoder().encode(content);
  if (isHandle(content)) return new Uint8Array(await new Response(content.fetch()).arrayBuffer());
  return content;
};

export const sendBytes = async (remote: Remote, path: string, bytes: Uint8Array): Promise<void> => {
  const first = bytes.subarray(0, CHUNK);
  await must(remote, `umask 077; cat > ${pathArg(path)}`, { stdin: first });
  for (let offset = CHUNK; offset < bytes.length; offset += CHUNK) {
    await must(remote, `cat >> ${pathArg(path)}`, {
      stdin: bytes.subarray(offset, offset + CHUNK),
    });
  }
};

// Follows the link chain one hop at a time, so a broken link names the file it would create
// (as an open for writing does) and a name ending in whitespace survives.
const RESOLVE = [
  "n=0",
  'while [ -L "$p" ]; do',
  `  n=$((n + 1)); [ "$n" -le ${MAX_LINKS} ] || { echo "ELOOP: too many symbolic links" >&2; exit 40; }`,
  '  t=$(readlink -- "$p" && printf x) || exit 1; t=${t%x}; t=${t%?}',
  "  case $p in */*) d=${p%/*};; *) d=.;; esac",
  '  case $t in /*) p=$t;; *) p="$d/$t";; esac',
  "done",
  "printf '%s' \"$p\"",
].join("\n");

const parentOf = (path: string): string => {
  const cut = path.lastIndexOf("/");
  return cut < 0 ? "." : cut === 0 ? "/" : path.slice(0, cut);
};

export const write = async (
  remote: Remote,
  path: string,
  content: string | Uint8Array | ReadHandle,
  options: { readonly createParentDirs?: boolean } = {},
): Promise<{ readonly path: string; readonly bytesWritten: number }> => {
  const bytes = await bytesOf(content);
  const resolved = (await must(remote, `p=${pathArg(path)}\n${RESOLVE}`)).stdout;
  const parent = pathArg(parentOf(resolved));
  const ready = options.createParentDirs === true ? `mkdir -p ${parent}` : `[ -d ${parent} ]`;
  const target = pathArg(resolved);
  const staged = pathArg(`${resolved}.herdr-bunshin-${Bun.randomUUIDv7()}.tmp`);
  const notDir = `if [ -d ${target} ]; then exit 21; fi`;
  try {
    const opened = await run(remote, `${ready} || exit 44; ${notDir}; umask 077; cat > ${staged}`, {
      stdin: bytes.subarray(0, CHUNK),
    });
    if (opened.code === 44) throw new Error(`ENOENT: no such file or directory, open '${path}'`);
    if (opened.code === 21)
      throw new Error(`EISDIR: illegal operation on a directory, open '${path}'`);
    if (opened.code !== 0) throw new Error(lastLine(opened.stderr, "write failed"));
    for (let offset = CHUNK; offset < bytes.length; offset += CHUNK) {
      await must(remote, `cat >> ${staged}`, { stdin: bytes.subarray(offset, offset + CHUNK) });
    }
    const keepMode = `m=$(stat -c %a ${target} 2>/dev/null || stat -f %Lp ${target} 2>/dev/null) && chmod "$m" ${staged}`;
    const placed = await run(
      remote,
      `${notDir}; if [ -e ${target} ]; then ${keepMode}; fi; mv -f ${staged} ${target}`,
    );
    if (placed.code === 21)
      throw new Error(`EISDIR: illegal operation on a directory, open '${path}'`);
    if (placed.code !== 0) throw new Error(lastLine(placed.stderr, "write failed"));
  } catch (error) {
    // Best effort: the write's own failure is the error to report, even if this cleanup fails too.
    await run(remote, `rm -f ${staged}`).catch(() => undefined);
    throw error;
  }
  return { path, bytesWritten: bytes.length };
};

/** The unified dialect's edit: all edits apply to the file as it was, or none does. */
export const editText = async (remote: Remote, path: string, edits: readonly Edit[]) =>
  write(remote, path, applyEdits(fail, path, await readText(remote, path), edits));

export const edit = async (
  remote: Remote,
  path: string,
  spec: { readonly exact: string; readonly replacement: string },
) => {
  if (spec.exact === "") throw new ComposedToolInputError("exact substring must not be empty");
  const parts = (await readText(remote, path)).split(spec.exact);
  if (parts.length === 1) throw new ComposedToolInputError("exact substring was not found");
  const content = parts.join(spec.replacement);
  const writeResult = await write(remote, path, content);
  return { path, content, replacements: parts.length - 1, writeResult };
};
