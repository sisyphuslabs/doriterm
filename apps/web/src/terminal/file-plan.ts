/** The most raw bytes one `terminal.put` takes (herdr-core's `put::MAX_BYTES`, 8 MiB): one part of a larger file. */
export const MAX_PUT_BYTES = 8 << 20;

/** The most a file is sent in parts from a device that holds it alone (a phone, a browser): 1 GiB (#3224). */
export const MAX_PARTS_BYTES = 1 << 30;

/** A file the desktop app found on this computer's disk, and the hc core that runs here. */
export interface Holder {
  readonly path: string;
  readonly core: string;
}

/** The machines a paste can reach, by permanent core id. */
export interface Reach {
  /** The terminal's machine. */
  readonly target: string;
  /** Each core reachable through the connected one: its name there, or null for the connected core itself. */
  readonly cores: ReadonlyMap<string, string | null>;
}

/**
 * How one file reaches the terminal (#3224):
 * - `path`: it is already on the terminal's machine; its path is typed and nothing moves.
 * - `put`: one `terminal.put`, as before.
 * - `reference`: it stays on the machine that holds it (`on`, null for the connected core); a doriterm://file/ token
 *   names it and the agent fetches it over hc.
 * - `parts`: it is sent in `terminal.put` parts and joined on the terminal's machine.
 * - `too-large`: none of those can take it.
 */
export type FilePlan =
  | { readonly kind: "path"; readonly path: string }
  | { readonly kind: "put" }
  | { readonly kind: "reference"; readonly path: string; readonly on: string | null }
  | { readonly kind: "parts" }
  | { readonly kind: "too-large" };

export function decide(size: number, holder: Holder | null, reach: Reach): FilePlan {
  if (holder !== null && holder.core === reach.target) return { kind: "path", path: holder.path };
  if (size <= MAX_PUT_BYTES) return { kind: "put" };
  const on = holder === null ? undefined : reach.cores.get(holder.core);
  if (holder !== null && on !== undefined) return { kind: "reference", path: holder.path, on };
  return size <= MAX_PARTS_BYTES ? { kind: "parts" } : { kind: "too-large" };
}

/** A size as a notice shows it, rounded up to a tenth so a file just past a limit never reads as the limit (#827). */
export const megabytesUp = (bytes: number): string => `${(Math.ceil((bytes / (1 << 20)) * 10) / 10).toFixed(1)} MB`;

/** What a reference names: the file, where it is, and what it held when it was pasted. */
export interface FileRef {
  readonly machine: string;
  readonly path: string;
  readonly core: string;
  readonly size: number;
  readonly sha256: string;
  /** Last changed, ms since the epoch. */
  readonly mtime: number;
}

// What would end the token in a prompt or a shell word, or make it ambiguous: %-encoded, as UTF-8 bytes.
const UNSAFE = /[%?#&'"<>`\\/\s\p{Cc}]/gu;
const escape = (segment: string): string =>
  segment.replace(UNSAFE, (char) =>
    [...new TextEncoder().encode(char)].map((byte) => `%${byte.toString(16).toUpperCase().padStart(2, "0")}`).join(""),
  );

/**
 * The token typed for a file left where it is: `doriterm://file/<machine>/<path>?core=..&size=..&sha256=..&mtime=..`,
 * which the doriterm-ultimate skill's `dt.files.fetch` resolves. Readable as it stands: only what would break it is
 * %-encoded, so a name in any script reads as written.
 */
export function fileRefToken(ref: FileRef): string {
  const path = ref.path
    .split("/")
    .filter((segment) => segment !== "")
    .map(escape)
    .join("/");
  return `doriterm://file/${escape(ref.machine)}/${path}?core=${encodeURIComponent(ref.core)}&size=${ref.size}&sha256=${ref.sha256}&mtime=${ref.mtime}`;
}
