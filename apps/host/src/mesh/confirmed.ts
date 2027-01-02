import { hashOf, type Signed } from "@doriface/mesh";
import { indexOf, missingSince } from "./anti-entropy.ts";
import { type PeerFile, PeerValues } from "./peer-file.ts";

/** In the host's state dir: which of this host's records each peer is known to hold, kept across restarts. */
export const CONFIRMED_FILE = "mesh-confirmed.json";

const hashesOf = (stored: unknown): readonly string[] | undefined =>
  Array.isArray(stored) && stored.every((hash) => typeof hash === "string") ? stored : undefined;

/**
 * What each peer is known to hold (section 5.3: owed is what it is not known to hold). With a file it outlives a restart
 * (#5404): without one a host that starts again owes everything to everybody, and in a larger mesh the dials that say so
 * use up the budget its lines wait for. A file that is behind says less than the truth, so more is sent; a peer that lost
 * its own state asks for it when it starts, and its next hello replaces what is remembered of it. Until then the file can
 * say more than that peer holds: the sweeps must go on whatever the count here says, since they find out.
 */
export class Confirmed {
  readonly #records: () => readonly Signed[];
  readonly #held: PeerValues<readonly string[]>;

  constructor(records: () => readonly Signed[], file?: PeerFile) {
    this.#records = records;
    this.#held = new PeerValues(
      {
        what: "what the members hold",
        field: "held",
        parse: hashesOf,
        stored: (hashes) => this.#stored(hashes),
        durable: false,
      },
      file,
    );
  }

  /** The heads the peer's `hello` named. */
  heard(peer: string, heads: readonly string[]): void {
    this.#hold(peer, heads);
  }

  /**
   * A stored record a peer sent, and its past, is one it holds. Only stored hashes are kept, as the session's own set
   * does: refused ones would grow it without bound.
   */
  sent(peer: string, batch: readonly Signed[]): void {
    this.#hold(peer, [...new Set([...this.held(peer), ...this.#stored(batch.map(hashOf))])]);
  }

  /** The heads and records `peer` is known to hold: its last `hello`, and the stored records it sent since. */
  held(peer: string): readonly string[] {
    return this.#held.get(peer) ?? [];
  }

  /** How many stored records `peer` is not known to hold. */
  owedCount(peer: string): number {
    return this.#owed(peer).length;
  }

  /** Whether `peer` is known to hold the stored `record`. */
  holds(peer: string, record: Signed): boolean {
    const hash = hashOf(record);
    return !this.#owed(peer).some((owed) => hashOf(owed) === hash);
  }

  #owed(peer: string): readonly Signed[] {
    return missingSince(this.#records(), this.held(peer));
  }

  #hold(peer: string, hashes: readonly string[]): void {
    const before = new Set(this.held(peer));
    const now = new Set(hashes);
    if (before.size === now.size && now.isSubsetOf(before)) return;
    this.#held.set(peer, [...now]);
  }

  #stored(hashes: readonly string[]): readonly string[] {
    const { prevOf } = indexOf(this.#records());
    return hashes.filter((hash) => prevOf.has(hash));
  }
}
