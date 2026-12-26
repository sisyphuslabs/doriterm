import { isBrowsing } from "./browse-mode.ts";

/** What an open modal leaves behind it: a Base UI dialog or alert dialog marks the rest of the page aria-hidden. */
const BEHIND_MODAL = '[aria-hidden="true"], [inert]';
/** On a field that keeps the keyboard while it has it: one edited in place, or the one that pauses typing. */
export const HOLDS_KEYBOARD = "data-holds-keyboard";
/**
 * Layers that hold the keyboard while open: dialogs and alert dialogs (the palette is a dialog too), menus, which
 * Base UI opens without hiding the page, and a field edited in place (`data-holds-keyboard`, a space's name).
 */
const LAYERS = `dialog[open][aria-modal="true"],[role="dialog"], [role="alertdialog"], [role="menu"], [${HOLDS_KEYBOARD}]`;
/**
 * A trigger whose menu is open: Base UI leaves the keyboard on it until the menu takes it, and the menu is not modal, so
 * the keyboard leaving the trigger closes it (#4061).
 */
const OPEN_TRIGGER = '[aria-haspopup][aria-expanded="true"]';

/**
 * Whether a terminal may move keyboard focus into itself on its own: as its renderer starts, its stream attaches, its
 * pane becomes the focused one, or a press that started on it ends.
 * Never while a modal is open over it: focus would leave the open question, Esc would no longer reach it, and keys
 * typed next would go to the program behind it. Never while it is browsed read-only (browse-mode.ts): its focus is
 * the soft keyboard, and browsing is the state of having put it away.
 */
export function mayTakeFocus(terminal: HTMLElement): boolean {
  if (isBrowsing(terminal) || terminal.closest(BEHIND_MODAL) !== null) return false;
  const active = terminal.ownerDocument.activeElement;
  return (
    active === null ||
    terminal.contains(active) ||
    (active.closest(LAYERS) === null && active.closest(OPEN_TRIGGER) === null)
  );
}

/**
 * Whether the keyboard is nowhere a terminal starting on its own would take it from: on no element, the page itself
 * (where it lands when the focused terminal's view goes away), or inside `terminal` already.
 */
export function keyboardIsIdle(terminal: HTMLElement): boolean {
  const active = terminal.ownerDocument.activeElement;
  return active === null || active === terminal.ownerDocument.body || terminal.contains(active);
}
