import type { WTerm } from "@wterm/react";
import { useEffect } from "react";
import { currentPlatform } from "../keys/trigger.ts";
import { copiedText } from "./copied-text.ts";
import { isCopyKey } from "./copy-key.ts";
import { heldSelection, holdSelection, releaseSelection } from "./held-selection.ts";
import { longPressed } from "./long-press.ts";
import { keyboardIsIdle, mayTakeFocus } from "./may-take-focus.ts";

/** Keys that leave the held selection for a copy that is about to read it. */
function keepsSelection(event: KeyboardEvent): boolean {
  if (/^(Shift|Control|Alt|Meta|AltGraph|CapsLock|Fn)$/.test(event.key)) return true;
  return copies(event);
}

/**
 * The chords WTerm itself reads as a copy while it has a selection: Cmd+C, or Ctrl+C where it is not the program's. On a
 * Mac Ctrl+C (with or without Shift) is always the program's, as in every macOS terminal, so a held selection never
 * swallows it (#2625). The wterm patch reads the same keys as a copy, with the same Mac test.
 */
function copies(event: KeyboardEvent): boolean {
  const copyKey = event.metaKey || (event.ctrlKey && currentPlatform() !== "mac");
  return copyKey && !event.altKey && isCopyKey(event);
}

/**
 * Dragging across the rows selects their text natively, and the browser moves focus to the page body
 * on the way, so keys typed next went nowhere. When a press that started here ends (wherever the
 * pointer is by then) with focus outside the terminal, focus goes back to its input. A modal that opened meanwhile (a
 * question asked from the keyboard while the button was down) keeps the keyboard.
 *
 * A double or triple click selects a word or line in wterm's own click handler, after that mouseup, and wterm blurs its
 * input as it does: the same restore runs again on that click (#516). wterm's handler was added first, so it has run.
 * A held finger's selection (use-long-press-select.ts, #195) is not the press's to drop: the mouse events a tap
 * synthesizes after it arrive with the range already held, and they leave it alone.
 */
export function useFocusAfterSelect(wt: WTerm | null, trimCopy: boolean): void {
  useEffect(() => {
    if (wt === null) return undefined;
    const element = wt.element;
    const document = element.ownerDocument;
    const restore = (): void => {
      if (element.contains(document.activeElement) || !element.isConnected || !mayTakeFocus(element)) return;
      const selection = document.getSelection();
      const range = selection !== null && selection.rangeCount > 0 ? within(element, selection.getRangeAt(0)) : null;
      // The selection is emptied before the input takes focus, so focusing puts the input's caret back as the document's
      // selection. Emptied after, the input keeps focus with no caret, and macOS's Korean input method commits each jamo.
      if (!longPressed(element) && heldSelection(element) === null) keepPressSelection(selection, element, range);
      wt.focus();
    };
    const press = (event: MouseEvent): void => {
      if (event.button === 0) document.addEventListener("mouseup", restore, { once: true });
    };
    const multiClick = (event: MouseEvent): void => {
      if (event.button === 0 && event.detail >= 2) restore();
    };
    const drop = (): void => releaseSelection(element);
    const buttonDown = (event: MouseEvent): void => {
      if (event.button !== 0 || longPressed(element)) return;
      // A press in a menu or a dialog is acting on the selection its items show, not leaving it.
      if (
        event.target instanceof Element &&
        event.target.closest("[role=menu],dialog[open][aria-modal=true],[role=dialog],[role=alertdialog]") !== null
      )
        return;
      drop();
    };
    let copyingFallback = false;
    /** What a copy without the clipboard API has to put there: the selection may be another one by then. */
    let pending: string | undefined;
    const copy = (event: ClipboardEvent): void => {
      if (pending !== undefined && event.clipboardData !== null) {
        event.clipboardData.setData("text/plain", pending);
        event.preventDefault();
        pending = undefined;
        return;
      }
      if (copyingFallback || !keyboardIsIdle(element)) return;
      const held = heldSelection(element);
      if (held === null || event.defaultPrevented || event.clipboardData === null) return;
      const selection = document.getSelection();
      if (selection !== null && !selection.isCollapsed) return;
      event.clipboardData.setData("text/plain", copiedText(held.text, trimCopy));
      event.preventDefault();
    };
    const fallbackCopy = (text: string): void => {
      if (typeof document.execCommand !== "function") return;
      pending = text;
      let taken = false;
      try {
        document.execCommand("copy");
        taken = pending === undefined;
      } catch {
        // A browser that throws here gets the text from the field below.
      } finally {
        // Left behind, it would replace what the next copy puts on the clipboard.
        pending = undefined;
      }
      if (taken || document.body === null) return;
      const prev = document.activeElement;
      const area = document.createElement("textarea");
      area.value = text;
      area.setAttribute("readonly", "");
      area.style.cssText = "position:fixed;left:-9999px;top:0;opacity:0;pointer-events:none;";
      copyingFallback = true;
      try {
        document.body.append(area);
        area.focus({ preventScroll: true });
        area.select();
        document.execCommand("copy");
      } finally {
        area.remove();
        if (prev instanceof HTMLElement && prev.isConnected) prev.focus({ preventScroll: true });
        copyingFallback = false;
      }
    };
    const onKeyDown = (event: KeyboardEvent): void => {
      // Typed into a dialog or another field: no business of this terminal's selection.
      if (!keyboardIsIdle(element)) return;
      if (!keepsSelection(event)) {
        drop();
        return;
      }
      if (!copies(event)) return;
      const held = heldSelection(element);
      if (held === null) return;
      const selection = document.getSelection();
      if (selection !== null && !selection.isCollapsed) return;
      // WTerm copies Ctrl+C only while its own, native selection exists. The held one replaces it, so the key is
      // answered here instead of reaching the program as ^C.
      event.preventDefault();
      event.stopPropagation();
      const copied = copiedText(held.text, trimCopy);
      // The next Ctrl+C is the program's again. Not before the key is up: its repeats would stop the program.
      if (event.ctrlKey && !event.shiftKey) document.addEventListener("keyup", drop, { once: true });
      if (copied === "") return;
      const clipboard = navigator.clipboard;
      if (typeof clipboard?.writeText === "function") {
        void clipboard.writeText(copied).catch(() => fallbackCopy(copied));
      } else {
        fallbackCopy(copied);
      }
    };
    // Text no key came with (dictated, picked, suggested) ends the selection as a typed key does, once it is committed:
    // what is still composing leaves it (#592).
    const onInput = (event: Event): void => {
      if (!(event as InputEvent).isComposing) drop();
    };
    const onComposed = (event: CompositionEvent): void => {
      if (event.data !== "") drop();
    };
    const selectionChanged = (): void => {
      if (copyingFallback) return;
      const selection = document.getSelection();
      if (selection !== null && !selection.isCollapsed) drop();
    };
    element.addEventListener("mousedown", press);
    element.addEventListener("click", multiClick);
    document.addEventListener("mousedown", buttonDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    element.addEventListener("input", onInput);
    element.addEventListener("compositionend", onComposed);
    document.addEventListener("selectionchange", selectionChanged);
    document.addEventListener("copy", copy);
    return () => {
      element.removeEventListener("mousedown", press);
      element.removeEventListener("click", multiClick);
      document.removeEventListener("mouseup", restore);
      document.removeEventListener("mousedown", buttonDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("keyup", drop);
      element.removeEventListener("input", onInput);
      element.removeEventListener("compositionend", onComposed);
      document.removeEventListener("selectionchange", selectionChanged);
      document.removeEventListener("copy", copy);
      releaseSelection(element);
    };
  }, [wt, trimCopy]);
}

/**
 * The press's selection is held by the terminal, never put back into the document. Focusing the input is what keeps
 * the keyboard (#516); a non-collapsed document selection over the rows, though, makes the browser treat the focused
 * input as a non-editable selection, and the OS input method stops starting compositions: every Hangul keystroke then
 * arrives as its own jamo (#592). The held range is painted as the same cells and copied as the same text.
 */
export function keepPressSelection(selection: Selection | null, element: Element, range: Range | null): void {
  if (range === null || range.collapsed) {
    releaseSelection(element);
    return;
  }
  selection?.removeAllRanges();
  holdSelection(element, range);
}

/** The part of `range` over `element`: a drag let go over the pane beside it ends in that one's rows. */
function within(element: Element, range: Range): Range {
  const part = range.cloneRange();
  if (!element.contains(part.startContainer)) part.setStart(element, 0);
  if (!element.contains(part.endContainer)) part.setEnd(element, element.childNodes.length);
  return part;
}
