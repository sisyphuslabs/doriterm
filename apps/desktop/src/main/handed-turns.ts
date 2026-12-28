import { isHandedTurn, type HandedTurn, type PageGiven } from "../shared/browser.ts";

/** How many ended turns the app remembers. */
const OVER_KEPT = 100;

/** A page's scheme and host, all the app keeps of its address; null when it has no web address. */
const siteOf = (address: string | null): string | null => (address === null ? null : new URL(address).origin);

/**
 * The pages agents gave to the person that they have not given back (#5510), one for each pane. The app keeps them itself
 * and saves them before it asks: a pane that closes or leaves the layout, a page reloaded and an app started again end
 * none. Only the person's press does, one press for each.
 */
export class HandedTurns {
  readonly #turns: Map<string, HandedTurn>;
  /** The latest ones given back: a pane that comes back, or a hold written anew, does not ask for them again. */
  #over: readonly HandedTurn[];
  readonly #save: (turns: readonly HandedTurn[]) => boolean;

  constructor(saved: unknown, save: (turns: readonly HandedTurn[]) => boolean) {
    const kept = Array.isArray(saved) ? saved.filter(isHandedTurn) : [];
    this.#over = kept.filter((turn) => turn.over === true);
    this.#turns = new Map(kept.filter((turn) => turn.over !== true).map((turn) => [turn.pane, turn]));
    this.#save = save;
  }

  get list(): readonly HandedTurn[] {
    return [...this.#turns.values()];
  }

  /**
   * Begins the person's turn on a page at `address`; one under way on that pane goes on as it is. False for one they ended
   * already.
   */
  begin(page: PageGiven, address: string | null, since: number): boolean {
    if (this.#turns.has(page.pane)) return true;
    if (this.isOver(page.id)) return false;
    const { pane, id, by, reason } = page;
    const turn = { pane, id, by, reason, since, site: siteOf(address) };
    if (!this.#save([...this.#over, ...this.list, turn]))
      throw new Error("the hand-over could not be saved, so nobody is asked");
    this.#turns.set(turn.pane, turn);
    return true;
  }

  /** Whether the person ended the hand-over `id`, one of the latest hundred. */
  isOver(id: string): boolean {
    return this.#over.some((turn) => turn.id === id);
  }

  /** The person gave pane `pane`'s page back; should that not be saved, the next start asks them once more. */
  end(pane: string): void {
    const turn = this.#turns.get(pane);
    if (turn === undefined) return;
    this.#turns.delete(pane);
    this.#over = [...this.#over, { ...turn, over: true } as const].slice(-OVER_KEPT);
    this.#save([...this.#over, ...this.list]);
  }
}
