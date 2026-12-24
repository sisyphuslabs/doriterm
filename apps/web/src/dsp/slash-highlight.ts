/** The extension's node for the composer's slash menu. */
export const SLASH_MENU_ID = "dock/slashmenu";
const UP = "\u001b[A";
const DOWN = "\u001b[B";
const BACKSPACE = "\u007f";

/** The arrows sent since the newest marker, and that marker; what the menu replays on the extension's answer. */
export interface SlashKeys {
  readonly mark: number;
  readonly arrows: readonly (1 | -1)[];
}

/** What the extension last said: its position, the last marker it met and the arrows it took since. */
export interface SlashAnswer {
  readonly index: number;
  readonly mark: number | undefined;
  readonly moves: number;
}

/**
 * The highlight as it will be once the extension has read every key sent (#4689, specs/tla/slash-highlight.tla.ts). Only
 * an answer to the newest marker can be built on: any other is about a list or a count this side does not know.
 */
export function slashIndex(answer: SlashAnswer, keys: SlashKeys, size: number): number {
  if (size === 0 || answer.mark !== keys.mark) return answer.index;
  return keys.arrows.slice(answer.moves).reduce<number>((at, step) => (at + step + size) % size, answer.index);
}

/**
 * Follows the person's keys to a program that may show a slash menu. Behind each input that can change the menu's list a
 * marker goes out, in order with the keys, so both sides count arrows from the same point.
 */
export class SlashKeyLog {
  // Two views of one terminal must not take each other's marker for their own.
  #keys: SlashKeys = { mark: Math.floor(Math.random() * 2 ** 40), arrows: [] };
  /** The input since a `/` is still one word, so a menu may be open that this side has not been shown yet. */
  #word = false;
  #lost = false;

  get keys(): SlashKeys {
    return this.#keys;
  }

  /** Takes one input; the marker to send before or behind it, if any. */
  typed(data: string, menuOpen: boolean): { readonly before?: number; readonly behind?: number } {
    const lost = this.#lost;
    this.#lost = false;
    if (data === UP || data === DOWN) {
      const before = lost && (menuOpen || this.#word) ? { before: this.#next() } : {};
      this.#keys = { mark: this.#keys.mark, arrows: [...this.#keys.arrows, data === UP ? -1 : 1] };
      return before;
    }
    if (data.startsWith("/")) this.#word = true;
    else if (data !== BACKSPACE && [...data].some((char) => char <= " ")) this.#word = false;
    return menuOpen || this.#word ? { behind: this.#next() } : {};
  }

  /** Input that waited for a lost link was dropped: what the program got is not known. */
  dropped(): void {
    this.#next();
    this.#lost = true;
  }

  #next(): number {
    this.#keys = { mark: this.#keys.mark + 1, arrows: [] };
    return this.#keys.mark;
  }
}
