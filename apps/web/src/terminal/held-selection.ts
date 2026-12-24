import type { PinnedRange } from "@wterm/dom";

/**
 * A selection a press left in a terminal, held by the view instead of the document.
 *
 * A non-collapsed document selection over the terminal's rows tells the browser that the focused input is a
 * non-editable selection. The OS input method then never starts a composition, so each Hangul keystroke arrives as its
 * own jamo instead of a syllable (#592). The rows are painted from the held range (use-selection-cells.ts) and its text
 * is what copy puts on the clipboard (use-focus-after-select.ts), so the selection still looks and copies as it did.
 *
 * The range is pinned to the cells it selects (wterm's pinRange, as wterm tracks its own selection): a refit rebuilds
 * the row elements, as when a lift lowers a phone's keyboard, and the held range is rebuilt over the new rows (#3377).
 */

export interface HeldSelection {
  readonly range: Range;
  readonly text: string;
}

export interface RangePinner {
  /** Pins a range to its cells; `moved` runs when the terminal renders the cells again. */
  readonly pin: (range: Range, moved: () => void) => PinnedRange | null;
  /** The range's text with the terminal's line breaks: each line is an element, and the range itself has none. */
  readonly text: (range: Range) => string | null;
}

interface Held {
  readonly range: Range;
  readonly text: string;
  readonly pin: PinnedRange | null;
}

const held = new WeakMap<Element, Held>();
const pinners = new WeakMap<Element, RangePinner>();
const watchers = new WeakMap<Element, Set<() => void>>();

/** Pins what `element` holds from now on with `pinner`; returns the unregister. */
export function pinHeldRanges(element: Element, pinner: RangePinner): () => void {
  pinners.set(element, pinner);
  return () => {
    if (pinners.get(element) === pinner) pinners.delete(element);
  };
}

/**
 * Holds `range` for `element`, and tells whatever paints it that it changed. While some of its rows are not drawn its
 * text cannot be told, and what is held stays as it was.
 */
export function holdSelection(element: Element, range: Range): void {
  const pinner = pinners.get(element);
  const text = pinner === undefined ? range.toString() : pinner.text(range);
  if (text === null) return;
  held.get(element)?.pin?.dispose();
  held.set(element, { range, text, pin: pinner?.pin(range, () => notify(element)) ?? null });
  notify(element);
}

/** What `element` holds, over its rows as they are now, or null when it holds nothing. */
export function heldSelection(element: Element): HeldSelection | null {
  const current = held.get(element);
  if (current === undefined) return null;
  return { range: current.pin?.range() ?? current.range, text: current.text };
}

/** Lets go of what `element` holds, if anything. */
export function releaseSelection(element: Element): void {
  const current = held.get(element);
  if (current === undefined) return;
  current.pin?.dispose();
  held.delete(element);
  notify(element);
}

/** Runs `paint` when what `element` holds changes; returns the unsubscribe. */
export function onHeldSelection(element: Element, paint: () => void): () => void {
  const forElement = watchers.get(element) ?? new Set<() => void>();
  forElement.add(paint);
  watchers.set(element, forElement);
  return () => {
    forElement.delete(paint);
    if (forElement.size === 0) watchers.delete(element);
  };
}

function notify(element: Element): void {
  for (const paint of watchers.get(element) ?? []) paint();
}
