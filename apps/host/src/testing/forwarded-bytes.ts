/** The DATA payload bytes a test relay forwarded on each session, each way: the unit ACK and CREDIT count. */
export class ForwardedBytes {
  readonly #sessions = new Map<number, { toHost: number; fromHost: number }>();

  of(sessionId: number): { readonly toHost: number; readonly fromHost: number } {
    return { ...this.#counts(sessionId) };
  }

  toHost(sessionId: number, bytes: number): void {
    this.#counts(sessionId).toHost += bytes;
  }

  fromHost(sessionId: number, bytes: number): void {
    this.#counts(sessionId).fromHost += bytes;
  }

  #counts(sessionId: number): { toHost: number; fromHost: number } {
    const counts = this.#sessions.get(sessionId) ?? { toHost: 0, fromHost: 0 };
    this.#sessions.set(sessionId, counts);
    return counts;
  }
}
