import type { WTerm } from "@wterm/react";
import { useEffect } from "react";
import { actionKeys } from "../keys/keymap.ts";
import type { Keymap } from "../keys/defaults.ts";
import type { Platform } from "../keys/trigger.ts";
import { isBrowsing } from "./browse-mode.ts";
import { heldSelection } from "./held-selection.ts";
import { longPressed } from "./long-press.ts";

/** One row of the terminal's right-click menu: the action it runs, as its key would, with that key's chips. */
export interface TerminalMenuItem {
  readonly kind: "item";
  readonly action: string;
  readonly label: string;
  readonly enabled: boolean;
  readonly keys?: readonly string[];
}

export type TerminalMenuEntry = TerminalMenuItem | { readonly kind: "separator" };

export interface TerminalMenuState {
  /** The text selected when the menu opened; empty when nothing was. */
  readonly selection: string;
  /** The terminal is browsed read-only (browse-mode.ts): nothing that writes to it is offered. */
  readonly readOnly: boolean;
  readonly keymap: Keymap;
  readonly platform: Platform;
}

const ROWS: readonly (readonly [action: string, label: string] | null)[] = [
  ["terminal.copy", "Copy"],
  ["terminal.paste", "Paste"],
  ["terminal.select_all", "Select all"],
  null,
  ["terminal.search", "Find…"],
  ["terminal.clear", "Clear screen"],
  null,
  ["pane.split:right", "Split right"],
  ["pane.split:down", "Split down"],
  null,
  ["tab.new", "New tab"],
  ["pane.close", "Close pane"],
];

/** What a read-only terminal leaves out: each would write to the program. */
const WRITES = new Set(["terminal.paste", "terminal.clear"]);

/**
 * The menu a terminal's right-click opens, as other terminals draw theirs: the clipboard first, then find and clear,
 * then the pane's own actions. Each shows the live keymap's shortcut for this platform, so a rebind shows here too.
 */
export function terminalMenuEntries(state: TerminalMenuState): TerminalMenuEntry[] {
  const entries: TerminalMenuEntry[] = [];
  for (const row of ROWS) {
    if (row === null) {
      entries.push({ kind: "separator" });
      continue;
    }
    const [action, label] = row;
    if (state.readOnly && WRITES.has(action)) continue;
    const keys = actionKeys(state.keymap, action, state.platform);
    const enabled = action !== "terminal.copy" || state.selection !== "";
    entries.push(
      keys === undefined ? { kind: "item", action, label, enabled } : { kind: "item", action, label, enabled, keys },
    );
  }
  return entries;
}

/** The part of a contextmenu event the choice reads. */
export interface MenuPress {
  readonly shiftKey: boolean;
  /** "touch" for a held finger (Android sends contextmenu for it); a mouse, a pen or a key otherwise. */
  readonly pointerType?: string;
}

/**
 * Where a right-click in the terminal goes. A held finger is the long-press selection's (use-long-press-select.ts).
 * A program that tracks the mouse (tmux, vim, htop with mouse mode) gets the press as a report, as in xterm, Ghostty
 * and iTerm2; Shift opens the menu anyway, as Shift already makes a drag select whatever the program asked. Reading a
 * terminal read-only sends the program nothing, so its menu always opens.
 */
export function rightClickGoesTo(press: MenuPress, tracking: number, browsing: boolean): "menu" | "program" | "touch" {
  if (press.pointerType === "touch") return "touch";
  if (tracking !== 0 && !press.shiftKey && !browsing) return "program";
  return "menu";
}

/** Where the menu opens and what was selected as it did. */
export interface TerminalMenuOpen {
  readonly x: number;
  readonly y: number;
  readonly selection: string;
}

/**
 * Opens the terminal's menu on its right-click (Ctrl+click on macOS, the Menu key), in place of the browser's or the
 * desktop shell's own. A right-click a mouse-tracking program takes only cancels the browser's menu: wterm has sent it
 * the press already. The selection is read before the pane takes the keyboard, since a focus can collapse it.
 */
export function useTerminalMenu(wt: WTerm | null, open: (at: TerminalMenuOpen) => void): void {
  useEffect(() => {
    if (wt === null) return undefined;
    const element = wt.element;
    const onMenu = (event: MouseEvent): void => {
      const pointerType = event instanceof PointerEvent ? event.pointerType : undefined;
      const press =
        pointerType === undefined ? { shiftKey: event.shiftKey } : { shiftKey: event.shiftKey, pointerType };
      const goes = rightClickGoesTo(press, wt.bridge?.mouseTracking?.() ?? 0, isBrowsing(element));
      if (goes === "touch" || longPressed(element)) return;
      event.preventDefault();
      if (goes === "program") return;
      const selection = wt.getSelectionText() ?? heldSelection(element)?.text ?? "";
      // The Menu key reports no pointer: the menu opens at the terminal's corner instead of the page's.
      const box = element.getBoundingClientRect();
      const keyed = event.clientX === 0 && event.clientY === 0;
      const at = keyed ? { x: box.left + 8, y: box.top + 8 } : { x: event.clientX, y: event.clientY };
      // The pane the click is in becomes the focused one, so its pane actions act on it.
      if (!isBrowsing(element) && !element.contains(element.ownerDocument.activeElement)) wt.focus();
      open({ ...at, selection });
    };
    element.addEventListener("contextmenu", onMenu, { capture: true });
    return () => element.removeEventListener("contextmenu", onMenu, { capture: true });
  }, [wt, open]);
}
