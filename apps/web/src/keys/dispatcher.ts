import { createContext, useContext, useEffect, useMemo, useRef } from "react";
import { browserKeyAt } from "../browser/browser-keys.ts";
import { type FeatureEntry, withFeatureEntry } from "../telemetry/feature-entry.ts";
import { actionFor, type Scope } from "./actions.ts";
import { resolveKeymap } from "./keymap.ts";
import { useOverrides } from "./keymap-store.ts";
import { TEXT_FIELD_KEEPS } from "./text-field-keys.ts";
import { currentPlatform, triggerFromEvent } from "./trigger.ts";

/**
 * Returns true when the action ran; false lets the key reach the page. `programReceives` is false when no key would reach
 * a focused terminal's program: a Meta chord (Cmd on macOS, the Super key elsewhere), which the terminal never encodes,
 * or an action chosen from a list, which has no key at all. An action that would leave its key to the program keeps it.
 */
export type ActionHandler = (action: string, programReceives?: boolean) => boolean;

const handlers: Record<Scope, Set<ActionHandler>> = { app: new Set(), terminal: new Set() };

/** Runs when no handler takes an action, e.g. the desktop app closing its window on close-tab with nothing to close. */
const fallbacks = new Map<string, () => boolean>();

export function setActionFallback(id: string, fallback: () => boolean): void {
  fallbacks.set(id, fallback);
}

function dispatch(scope: Scope, action: string, programReceives = true): boolean {
  for (const handler of handlers[scope]) if (handler(action, programReceives)) return true;
  return fallbacks.get(action)?.() ?? false;
}

let chosen = false;

/**
 * True while an action chosen from a list runs, rather than one a key sent: from the command palette, which closes once
 * runAction returns true and so is still open while the action runs, or from an item in the desktop app's native Shell
 * or View menu, which closes no dialog of the page's. A handler's guard against acting behind a modal does not apply
 * either way.
 */
export const actionChosen = (): boolean => chosen;

/** Runs a bound action as if its key was pressed; false when no handler took it. `entry`: where it was chosen. */
export function runAction(id: string, entry?: FeatureEntry): boolean {
  const action = actionFor(id);
  if (action === null) return false;
  chosen = true;
  try {
    // A chosen action has no key to leave to the program, so a pane move at a split edge counts as handled and the
    // palette closes (#2119, #1850).
    return withFeatureEntry(entry, () => dispatch(action.scope, id, false));
  } finally {
    chosen = false;
  }
}

/** True under a view that is kept but not shown (the workspace under Settings): its handlers take no action. */
export const ActionsPaused = createContext(false);

export function useActionHandler(scope: Scope, handler: ActionHandler): void {
  const latest = useRef(handler);
  latest.current = handler;
  const paused = useRef(false);
  paused.current = useContext(ActionsPaused);
  useEffect(() => {
    const entry: ActionHandler = (action, programReceives = true) =>
      !paused.current && latest.current(action, programReceives);
    handlers[scope].add(entry);
    return () => {
      handlers[scope].delete(entry);
    };
  }, [scope]);
}

function inTerminal(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest(".wterm") !== null;
}

function inFindBar(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest('[data-slot="find-bar"]') !== null;
}

const NOT_TEXT = new Set([
  "button",
  "checkbox",
  "color",
  "file",
  "hidden",
  "image",
  "radio",
  "range",
  "reset",
  "submit",
]);

function inTextField(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement) || inTerminal(target)) return false;
  if (target.isContentEditable || target instanceof HTMLTextAreaElement) return true;
  return target instanceof HTMLInputElement && !NOT_TEXT.has(target.type);
}

/**
 * Actions the browser itself carries out for a terminal, so their key must reach it uncancelled: paste runs as the
 * browser's own paste event (bracketed when the program asked, and through clipboard-paste-protection). The terminal's
 * key handling never sees the key, or it would encode it (ctrl+shift+v as ^V, shift+insert as ^[[2;2~) and cancel the
 * paste (#510).
 */
const BROWSER_RUNS = new Set(["terminal.paste"]);

/** A focused row of a list that can be reordered (`data-reorder-keys`) moves itself with the tab move keys (#140). */
function inReorderableRow(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest("[data-reorder-keys]") !== null;
}

/** A focused image or PDF viewer (`data-viewer-keys`) zooms its own content with the text-size keys, as Preview does. */
const VIEWER_KEEPS = new Set(["app.zoom_in", "app.zoom_out", "app.zoom_reset"]);

function inViewer(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest("[data-viewer-keys]") !== null;
}

/** A focused browser pane (`data-browser-keys`) runs the browser's own keys (⌘L, F5, ⌘F) as a browser does (#3449). */
function inBrowserPane(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest("[data-browser-keys]") !== null;
}

export function useKeymapDispatcher(): void {
  const overrides = useOverrides();
  const keymap = useMemo(() => resolveKeymap(currentPlatform(), overrides), [overrides]);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || event.isComposing) return;
      const trigger = triggerFromEvent(event);
      if (trigger === null) return;
      // A browser key in a focused browser pane is the pane's own (its onKeyDown runs it); everywhere else, a terminal
      // included, the keymap keeps the chord.
      const where = { inBrowserPane: inBrowserPane(event.target), editing: inTextField(event.target) };
      if (browserKeyAt(trigger, currentPlatform(), where) !== null) return;
      const id = keymap.get(trigger);
      if (id === undefined) return;
      const action = actionFor(id);
      if (action === null) return;
      // Find asked for again from its own field selects the query again, as from the terminal.
      if (
        action.scope === "terminal" &&
        !inTerminal(event.target) &&
        !(id === "terminal.search" && inFindBar(event.target))
      )
        return;
      // The tab move keys stay with a text field (they select text) and with a reorderable row (they move the row).
      if (TEXT_FIELD_KEEPS.has(id) && (inTextField(event.target) || inReorderableRow(event.target))) return;
      if (VIEWER_KEEPS.has(id) && inViewer(event.target)) return;
      // A terminal's input stops at any Meta chord (Cmd on macOS, the Super key elsewhere) without sending bytes, so a
      // Meta key an action does not take would run the browser's or the desktop's own shortcut instead (#1172, #1850).
      const programReceives = !event.metaKey;
      if (withFeatureEntry("shortcut", () => dispatch(action.scope, id, programReceives))) {
        event.preventDefault();
        event.stopPropagation();
      } else if (BROWSER_RUNS.has(id)) event.stopPropagation();
    };
    window.addEventListener("keydown", onKeyDown, { capture: true });
    return () => window.removeEventListener("keydown", onKeyDown, { capture: true });
  }, [keymap]);
}
