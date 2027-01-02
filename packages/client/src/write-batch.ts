/** What a dialing side puts in one encrypted record (`DIALER_PLAINTEXT`), so a coalesced RPC microtask batch fits in one. */
export const MAX_COALESCED_RPC_BYTES = 65_518;

/** Whole frames that wait to go out in one write, in order. */
export class WriteBatch {
  readonly #frames: Uint8Array[] = [];
  #bytes = 0;

  get empty(): boolean {
    return this.#frames.length === 0;
  }

  /** Whether `frame` still goes out with what waits. */
  fits(frame: Uint8Array): boolean {
    return this.#bytes + frame.byteLength <= MAX_COALESCED_RPC_BYTES;
  }

  add(frame: Uint8Array): void {
    this.#frames.push(frame);
    this.#bytes += frame.byteLength;
  }

  clear(): void {
    this.#frames.length = 0;
    this.#bytes = 0;
  }

  /** All that waits as one piece, with `tail` behind it; nothing waits afterwards. */
  take(tail?: Uint8Array): Uint8Array {
    const chunks = this.#frames.splice(0);
    const total = this.#bytes + (tail?.byteLength ?? 0);
    this.#bytes = 0;
    if (tail === undefined && chunks.length === 1 && chunks[0] !== undefined) return chunks[0];
    const out = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      out.set(chunk, offset);
      offset += chunk.byteLength;
    }
    if (tail !== undefined) out.set(tail, offset);
    return out;
  }
}
