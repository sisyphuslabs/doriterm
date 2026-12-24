import type { Clock, Random } from "./clock.ts";

/** How long a round may take: sessions that wait for it go on then, whoever has not answered. */
export const ROUND_MS = 5_000;

/** One question each this long, so that machines returning together do not all reach one of them at the same moment. */
const ASK_GAP_MS = 100;
/** The number of machines a round is made for, this host included. */
export const ROUND_MACHINES = 4;

/**
 * After a start or a return of its uplink, this host refreshes its membership records from the other machines before it
 * accepts members' sessions. A round ends when each has answered or could not be reached, or after {@link ROUND_MS}.
 */
export class Round {
  readonly #clock: Clock;
  readonly #random: Random;
  /** Members that said nothing in a round others answered: asked again each time, but no session waits for them. */
  readonly #silent = new Set<string>();
  #running: PromiseWithResolvers<void> | undefined;
  #cancel: () => void = () => undefined;
  #cancelNext: () => void = () => undefined;

  constructor(clock: Clock, random: Random) {
    this.#clock = clock;
    this.#random = random;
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
    this.#cancelNext();
    this.#running?.resolve();
    this.#running = undefined;
  }

  /**
   * Runs `ask` for each of `members` in random order, {@link ASK_GAP_MS} apart, never waiting for an answer; it
   * resolves to whether the member answered, or to false once it could not be reached. Sessions waiting for a round
   * before wait for this one.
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
    const order = members.map((member) => ({ member, at: this.#random() })).toSorted((a, b) => a.at - b.at);
    const askFrom = (index: number): void => {
      const member = order[index]?.member;
      if (member === undefined) return;
      void ask(member).then(
        (answered) => settled(member.signPub, answered),
        () => settled(member.signPub, false),
      );
      this.#cancelNext = this.#clock.after(ASK_GAP_MS, () => askFrom(index + 1));
    };
    this.#cancelNext();
    askFrom(0);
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
