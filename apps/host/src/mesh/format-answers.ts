import type { FormatSupport } from "./format-readiness.ts";
import { type PeerFile, PeerValues } from "./peer-file.ts";

/** In the host's state dir: what each machine last said it reads, kept across restarts. */
export const FORMATS_FILE = "mesh-formats.json";

const sameReads = (a: readonly number[] | undefined, b: readonly number[] | undefined): boolean =>
  a === b || (a !== undefined && b !== undefined && a.length === b.length && a.every((value, i) => value === b[i]));

const readsOf = (stored: unknown): readonly number[] | undefined =>
  Array.isArray(stored) && stored.every((format) => Number.isSafeInteger(format)) ? stored : undefined;

/**
 * Not a record on purpose: a capability written into the signed DAG is the very thing an older member cannot read. With a
 * file, an answer outlives a restart: a machine that is offline when this host starts again is still counted as what it
 * said last, instead of holding every client admission back until it is back (#3069). A later answer replaces it.
 */
export class FormatAnswers {
  readonly #reads: PeerValues<readonly number[] | undefined>;

  constructor(file?: PeerFile) {
    this.#reads = new PeerValues<readonly number[] | undefined>(
      { what: "format answers", field: "reads", parse: readsOf, stored: (reads) => reads, durable: true },
      file,
    );
  }

  record(hostId: string, reads: readonly number[] | undefined): void {
    if (!this.#reads.has(hostId) || !sameReads(this.#reads.get(hostId), reads)) this.#reads.set(hostId, reads);
  }

  /**
   * Drops every answer whose member is no longer in the roster.
   *
   * Readiness ignores a non-member anyway, so this is not about correctness: it is about a host that runs for weeks holding
   * a statement from every machine it has ever met. The review of #956 asked for it.
   */
  keep(signPubs: ReadonlySet<string>): void {
    this.#reads.keep(signPubs);
  }

  all(): readonly FormatSupport[] {
    return this.#reads.all().map(([hostId, reads]) => ({ hostId, reads }));
  }
}
