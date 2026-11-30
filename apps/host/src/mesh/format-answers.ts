import { isRecord, readJson, writePrivateJson } from "../state/files.ts";
import type { FormatSupport } from "./format-readiness.ts";

/** In the host's state dir: what each machine last said it reads, kept across restarts. */
export const FORMATS_FILE = "mesh-formats.json";

/** Where the answers are kept, and where a file that cannot be read or written is reported. */
export interface AnswerFile {
  readonly path: string;
  readonly log: (line: string) => void;
}

const sameReads = (a: readonly number[] | undefined, b: readonly number[] | undefined): boolean =>
  a === b || (a !== undefined && b !== undefined && a.length === b.length && a.every((value, i) => value === b[i]));

function loaded(file: AnswerFile): readonly (readonly [string, readonly number[]])[] {
  try {
    const value = readJson(file.path);
    if (value === undefined) return [];
    if (!isRecord(value) || value["v"] !== 1 || !isRecord(value["reads"])) throw new Error("not a format answer file");
    return Object.entries(value["reads"]).flatMap(([hostId, reads]) =>
      Array.isArray(reads) && reads.every((format) => Number.isSafeInteger(format))
        ? [[hostId, reads as readonly number[]] as const]
        : [],
    );
  } catch (error) {
    file.log(`mesh: format answers not read, asked again: ${error instanceof Error ? error.message : String(error)}`);
    return [];
  }
}

/**
 * Not a record on purpose: a capability written into the signed DAG is the very thing an older member cannot read. With a
 * file, an answer outlives a restart: a machine that is offline when this host starts again is still counted as what it
 * said last, instead of holding every client admission back until it is back (#3069). A later answer replaces it.
 */
export class FormatAnswers {
  readonly #reads = new Map<string, readonly number[] | undefined>();
  readonly #file: AnswerFile | undefined;

  constructor(file?: AnswerFile) {
    this.#file = file;
    if (file !== undefined) for (const [hostId, reads] of loaded(file)) this.#reads.set(hostId, reads);
  }

  record(hostId: string, reads: readonly number[] | undefined): void {
    const known = this.#reads.has(hostId);
    const before = this.#reads.get(hostId);
    this.#reads.set(hostId, reads);
    if (!known || !sameReads(before, reads)) this.#save();
  }

  /**
   * Drops every answer whose member is no longer in the roster.
   *
   * Readiness ignores a non-member anyway, so this is not about correctness: it is about a host that runs for weeks holding
   * a statement from every machine it has ever met. The review of #956 asked for it.
   */
  keep(signPubs: ReadonlySet<string>): void {
    let dropped = false;
    for (const hostId of this.#reads.keys()) {
      if (signPubs.has(hostId)) continue;
      this.#reads.delete(hostId);
      dropped = true;
    }
    if (dropped) this.#save();
  }

  all(): readonly FormatSupport[] {
    return [...this.#reads].map(([hostId, reads]) => ({ hostId, reads }));
  }

  #save(): void {
    const file = this.#file;
    if (file === undefined) return;
    const reads = Object.fromEntries([...this.#reads].filter(([, held]) => held !== undefined));
    try {
      writePrivateJson(file.path, { v: 1, reads });
    } catch (error) {
      file.log(`mesh: format answers not kept: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}
