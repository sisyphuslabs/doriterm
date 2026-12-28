/** The extension's node for the composer's slash menu. */
export const SLASH_MENU_ID = "dock/slashmenu";
const BACKSPACE = "\u007f";
/** What a key's escape sequence starts with; the patterns below read what follows it. */
const CSI = "\u001b[";
/** Up or Down as it is pressed or held, also in the form a program gets that asks for each key's events (kitty keyboard). */
const ARROW = /^(?:1;(\d+)(?::[12])?)?([AB])$/;
/** A key let go, which such a program is told as well. */
const RELEASE = /^\d+(?::\d*)*;\d*:3(?:;[\d:]*)?[A-Za-z~]$/;
/** The bits of the lock keys; any other modifier makes an arrow another key. */
const LOCKS = 64 | 128;

function arrowOf(data: string): 1 | -1 | undefined {
  const arrow = data.startsWith(CSI) ? ARROW.exec(data.slice(CSI.length)) : null;
  if (arrow === null || ((Number(arrow[1] ?? 1) - 1) & ~LOCKS) !== 0) return undefined;
  return arrow[2] === "A" ? -1 : 1;
}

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
    if (data.startsWith(CSI) && RELEASE.test(data.slice(CSI.length))) return {};
    const lost = this.#lost;
    this.#lost = false;
    const arrow = arrowOf(data);
    if (arrow !== undefined) {
      const before = lost && (menuOpen || this.#word) ? { before: this.#next() } : {};
      this.#keys = { mark: this.#keys.mark, arrows: [...this.#keys.arrows, arrow] };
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
