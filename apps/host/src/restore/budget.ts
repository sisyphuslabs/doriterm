const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const MAX_ACTIVE_IDS = 4_096;

function take(times: number[], now: number, limit: number, duration: number): boolean {
  for (let first = times[0]; first !== undefined && first <= now - duration; first = times[0]) times.shift();
  if (times.length >= limit) return false;
  times.push(now);
  return true;
}

/**
 * The relay independently limits the source address on its restore-only upgrade route. The holder keeps at most
 * {@link MAX_ACTIVE_IDS} lookup ids, least recently used first: a full table evicts the stalest instead of refusing
 * every unseen lookup, so many random ids cannot turn the bound into a holder-wide denial of new restores.
 */
export class RestoreBudget {
  readonly #attempts = new Map<string, number[]>();
  readonly #global: number[] = [];

  get size(): number {
    return this.#attempts.size;
  }

  handshake(now: number): boolean {
    return take(this.#global, now, 120, MINUTE);
  }

  lookup(id: string, now: number): boolean {
    const prior = this.#attempts.get(id) ?? [];
    // Re-inserting keeps the map in least recently used order.
    this.#attempts.delete(id);
    this.#attempts.set(id, prior);
    for (const stalest of this.#attempts.keys()) {
      if (this.#attempts.size <= MAX_ACTIVE_IDS) break;
      this.#attempts.delete(stalest);
    }
    if (prior.filter((at) => at > now - MINUTE).length >= 5) return false;
    return take(prior, now, 30, DAY);
  }
}
