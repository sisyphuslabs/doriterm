/** With 15 dials to spare a minute and a round about every 15 s, each round finds some. */
const A_ROUND = 4;

/**
 * Asks a mesh's holders for restore requests, as many a round as there are dials to spare; the next round goes on from the
 * first one left out. A holder's last answer stands until it is asked again.
 */
export class PendingAsks<Holder extends { readonly hostId: string }, Request> {
  readonly #spare: () => boolean;
  #answers = new Map<string, readonly Request[]>();
  #next = 0;

  constructor(spare: () => boolean) {
    this.#spare = spare;
  }

  async round(
    holders: readonly Holder[],
    ask: (holder: Holder) => Promise<readonly Request[]>,
  ): Promise<readonly Request[]> {
    const from = this.#next % Math.max(1, holders.length);
    const inTurn = [...holders.slice(from), ...holders.slice(0, from)];
    const leftOut = inTurn.findIndex((_, index) => index === A_ROUND || !this.#spare());
    const asked = leftOut === -1 ? inTurn : inTurn.slice(0, leftOut);
    this.#next = from + asked.length;
    const replies = await Promise.allSettled(asked.map(ask));
    const answers = new Map(
      asked.map(({ hostId }, index) => {
        const reply = replies[index];
        return [hostId, reply?.status === "fulfilled" ? reply.value : []] as const;
      }),
    );
    this.#answers = new Map(
      holders.map(({ hostId }) => [hostId, answers.get(hostId) ?? this.#answers.get(hostId) ?? []]),
    );
    return [...this.#answers.values()].flat();
  }
}
