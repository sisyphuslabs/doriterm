import { messageOf } from "@doriface/protocol";
import { isRecord, readJson, writePrivateJson } from "../state/files.ts";

/** Where the values are kept, and where a file that cannot be read or written is reported. */
export interface PeerFile {
  readonly path: string;
  readonly log: (line: string) => void;
}

interface Kept<T> {
  /** What the values are, as the log names them. */
  readonly what: string;
  /** The file's field that holds them. */
  readonly field: string;
  /** A stored value read back; undefined when it is none. */
  readonly parse: (stored: unknown) => T | undefined;
  /** What is stored of a value; undefined keeps it out of the file. */
  readonly stored: (value: T) => unknown;
  /** Flushed to the disk before it counts as kept; a value whose loss costs only another question need not be. */
  readonly durable: boolean;
}

/** One value for each peer, kept in the host's state dir across restarts when it has a file. */
export class PeerValues<T> {
  readonly #values = new Map<string, T>();
  readonly #kept: Kept<T>;
  readonly #file: PeerFile | undefined;

  constructor(kept: Kept<T>, file: PeerFile | undefined) {
    this.#kept = kept;
    this.#file = file;
    if (file !== undefined) for (const [peer, value] of this.#loaded(file)) this.#values.set(peer, value);
  }

  has(peer: string): boolean {
    return this.#values.has(peer);
  }

  get(peer: string): T | undefined {
    return this.#values.get(peer);
  }

  all(): readonly (readonly [string, T])[] {
    return [...this.#values];
  }

  set(peer: string, value: T): void {
    this.#values.set(peer, value);
    this.#save();
  }

  /** Drops every peer that is not among `peers`. */
  keep(peers: ReadonlySet<string>): void {
    const gone = [...this.#values.keys()].filter((peer) => !peers.has(peer));
    for (const peer of gone) this.#values.delete(peer);
    if (gone.length > 0) this.#save();
  }

  #loaded(file: PeerFile): readonly (readonly [string, T])[] {
    const { what, field, parse } = this.#kept;
    try {
      const value = readJson(file.path);
      if (value === undefined) return [];
      const held = isRecord(value) && value["v"] === 1 ? value[field] : undefined;
      if (!isRecord(held)) throw new Error("not a file of this kind");
      const entries = Object.entries(held);
      const read = entries.flatMap(([peer, stored]) => {
        const one = parse(stored);
        return one === undefined ? [] : [[peer, one] as const];
      });
      const lost = entries.length - read.length;
      if (lost > 0) file.log(`mesh: ${what}: ${lost} of ${entries.length} entries not read, asked again`);
      return read;
    } catch (error) {
      file.log(`mesh: ${what} not read, asked again: ${messageOf(error)}`);
      return [];
    }
  }

  #save(): void {
    const file = this.#file;
    if (file === undefined) return;
    const { what, field, stored, durable } = this.#kept;
    try {
      const held = Object.fromEntries(this.all().map(([peer, value]) => [peer, stored(value)]));
      writePrivateJson(file.path, { v: 1, [field]: held }, durable);
    } catch (error) {
      file.log(`mesh: ${what} not kept: ${messageOf(error)}`);
    }
  }
}
