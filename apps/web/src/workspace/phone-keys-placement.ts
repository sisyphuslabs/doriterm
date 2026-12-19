/**
 * Where the riding keys' bottom edge sits. With the soft keyboard up they sit on it: at the inset where the keyboard
 * overlays the page, and at 0 where the page itself shrank for it (the installed iOS app), since the keyboard covers the
 * home indicator and its safe area then. Only a bar open with no keyboard (mouse-only) keeps the home inset.
 */
export function keysBottom(inset: number, keyboardUp: boolean): string {
  return keyboardUp ? `${inset}px` : "var(--safe-bottom)";
}

/**
 * The keys bar's own height at rest, which the terminal keeps clear until the bar reports its drawn one: one row of two
 * 3.25rem pills and 0.25rem above and below it (#2778). The input card, when open, adds to the reported height.
 */
export const KEYS_BAR_HEIGHT = "3.75rem";

/** How far up from the terminal's bottom the round keyboard button reaches: its 3rem and the gap below it. */
const KEYBOARD_BUTTON_CLEARANCE = "calc(max(1rem, calc(var(--safe-bottom) + 0.5rem)) + 3rem)";

/** How far up from the terminal's bottom the arrow pad reaches: its 0.75rem gap, three 3rem rows with their gaps and padding. */
const DIRECTION_PAD_CLEARANCE = "calc(0.75rem + 9rem + 0.5rem + 0.75rem + 2px)";

export interface KeysState {
  /** The keys ride on the soft keyboard, or (mouse-only) were opened by hand. */
  readonly riding: boolean;
  /** The session menu or the packs panel is open over keys that rode on the keyboard as it opened. */
  readonly held: boolean;
  readonly mouseOnly: boolean;
  readonly ended: boolean;
  readonly dictating: boolean;
  readonly browsing: boolean;
  readonly offline: boolean;
  /** The arrow pad is open over the keys. */
  readonly pad: boolean;
}

export interface KeysPlacement {
  /** The keys ride on the keyboard: the terminal keeps clear of them. */
  readonly keysOpen: boolean;
  /** The room the keys keep below themselves while docked under the terminal; null while they are not (see PhoneKeys). */
  readonly docked: string | null;
  /** What the terminal's jump button keeps clear of over its bottom right; null for nothing. */
  readonly jumpClearance: string | null;
}

/** Where a phone terminal's keys and round button go in a given state. */
export function keysPlacement(state: KeysState): KeysPlacement {
  const { riding, held, mouseOnly, ended, dictating, browsing, offline, pad } = state;
  // The packs panel takes the screen for a moment, so the bar stays under it as it does under the session menu: closing
  // the panel puts the person back on the terminal's keyboard.
  const keysOpen = !ended && !dictating && !browsing && (riding || held);
  // A touch phone's keys while its keyboard is down (#1526): the same panel as on the keyboard, under the terminal
  // (#2499), on the home inset and nothing else, as in the Herdr app: no tabs strip under it and no row of its own for a
  // round button (#2879). A mouse-only window opens its keys bar by hand instead.
  const docked = keysOpen || mouseOnly || dictating || browsing || offline || ended ? null : "var(--safe-bottom)";
  // The terminal's jump button stays clear of what floats over its bottom right: the round button (Read-only while
  // browsing, Show keys on a mouse-only window), or the arrow pad (#1555).
  const jumpClearance =
    offline || ended || dictating
      ? null
      : keysOpen || docked !== null
        ? pad
          ? DIRECTION_PAD_CLEARANCE
          : null
        : KEYBOARD_BUTTON_CLEARANCE;
  return { keysOpen, docked, jumpClearance };
}
