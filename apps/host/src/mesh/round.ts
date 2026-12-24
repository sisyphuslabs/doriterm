import type { Clock } from "./clock.ts";

/** How long a round may take: sessions that wait for it go on then, whoever has not answered. */
export const ROUND_MS = 5_000;

/**
 * The machines' own lines and people's devices dial within half a second of a return (BACKOFF_MIN_MS), and together they
 * can fill the 8 sessions a host may leave unanswered: the questions go after them. In a mesh of up to 4 machines there is
 * room for all, and nothing waits.
 */
const LINES_FIRST_MS = 1_000;
const ROOM_FOR_ALL = 4;
/** One question each this long. */
const ASK_GAP_MS = 100;
/**
 * With the members in turn (Gossip.toAsk) this leaves people room among the 8 sessions a host may leave unanswered, when
 * all machines of a mesh return at once and answer slowly.
 */
const ASKED_AT_ONCE = 2;
/** A member silent for this long holds back no other question. */
const HOLDS_BACK_MS = 1_000;
/** The number of machines a round is made for, this host included. */
export const ROUND_MACHINES = 8;

/**
 * After a start or a return of its uplink, this host refreshes its membership records from the other machines before it
 * accepts members' sessions. A round ends when each has answered or could not be reached, or after {@link ROUND_MS}.
 */
export class Round {
  readonly #clock: Clock;
  /** Members that said nothing in a round others answered: asked again each time, but no session waits for them. */
  readonly #silent = new Set<string>();
  #running: PromiseWithResolvers<void> | undefined;
  #cancel: () => void = () => undefined;
  #asking = new AbortController();

  constructor(clock: Clock) {
    this.#clock = clock;
  }

  /** Whether a round runs now. */
  get running(): boolean {
    return this.#running !== undefined;
  }

  /** Resolves once no round runs, at most {@link ROUND_MS} from now however often the uplink returns meanwhile. */
  async over(): Promise<void> {
    if (this.#running === undefined) return;
    const limit = Promise.withResolvers<boolean>();
    const cancel = this.#clock.after(ROUND_MS, () => limit.resolve(true));
    const rounds = async (): Promise<void> => {
      const round = this.#running?.promise.then(() => false);
      if (round !== undefined && !(await Promise.race([round, limit.promise]))) return rounds();
    };
    await rounds();
    cancel();
  }

  /** The host stops or leaves its mesh: nothing waits any longer. */
  stop(): void {
    this.#cancel();
    this.#asking.abort();
    this.#running?.resolve();
    this.#running = undefined;
  }

  /**
   * Runs `ask` for each of `members` in the order given, {@link ASK_GAP_MS} apart and at most {@link ASKED_AT_ONCE} at
   * a time; it resolves to whether the member answered, or to false once it could not be reached. Sessions waiting for a
   * round before wait for this one.
   */
  run<M extends { readonly signPub: string }>(members: readonly M[], ask: (member: M) => Promise<boolean>): void {
    const pending = new Set(members.map((member) => member.signPub));
    const known = pending.difference(this.#silent);
    const awaited = known.size === 0 ? new Set(pending) : known;
    const over = Promise.withResolvers<void>();
    let answers = 0;
    const settled = (signPub: string, answered: boolean): void => {
      if (answered) answers += 1;
      this.#silent.delete(signPub);
      pending.delete(signPub);
      if (awaited.delete(signPub) && awaited.size === 0) over.resolve();
    };
    if (awaited.size === 0) over.resolve();
    // Nobody's answer may mean that this host's own link failed: that says nothing about the members.
    void this.#until(over.promise, () => {
      if (answers > 0) for (const signPub of pending) this.#silent.add(signPub);
    });
    const out = new Set<Promise<void>>();
    const askFrom = async (index: number, stopped: AbortSignal): Promise<void> => {
      const member = members[index];
      if (member === undefined || stopped.aborted) return;
      const answer = ask(member).then(
        (answered) => settled(member.signPub, answered),
        () => settled(member.signPub, false),
      );
      const holdsBack = Promise.race([answer, this.#after(HOLDS_BACK_MS)]).then(() => void out.delete(holdsBack));
      out.add(holdsBack);
      await this.#after(ASK_GAP_MS);
      if (out.size >= ASKED_AT_ONCE) await Promise.race(out);
      return askFrom(index + 1, stopped);
    };
    this.#asking.abort();
    this.#asking = new AbortController();
    const { signal } = this.#asking;
    if (members.length < ROOM_FOR_ALL) void askFrom(0, signal);
    else void this.#after(LINES_FIRST_MS).then(() => askFrom(0, signal));
  }

  #after(ms: number): Promise<void> {
    return new Promise((resolve) => this.#clock.after(ms, resolve));
  }

  /** Before the uplink's first answer there is nobody to ask: sessions wait for the round that follows it. */
  await(): void {
    void this.#until(new Promise(() => undefined));
  }

  async #until(asked: Promise<unknown>, late: () => void = () => undefined): Promise<void> {
    const before = this.#running;
    const round = Promise.withResolvers<void>();
    this.#running = round;
    before?.resolve();
    const end = (): void => {
      if (this.#running !== round) return;
      this.#running = undefined;
      this.#cancel();
      round.resolve();
    };
    this.#cancel();
    this.#cancel = this.#clock.after(ROUND_MS, () => {
      late();
      end();
    });
    await asked;
    end();
  }
}
