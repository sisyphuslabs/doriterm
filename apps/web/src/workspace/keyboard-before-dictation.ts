import { type RefObject, useEffect, useRef } from "react";

/** Whether the focus is a terminal's own field, the one its soft keyboard types into. */
const inTerminal = (element: Element | null): boolean =>
  element instanceof HTMLTextAreaElement && element.closest("[data-terminal]") !== null;

/**
 * Reads `upNow` as each press on `target` begins, on its pointerdown in the capture phase, before the press moves the
 * focus; returns the last such read, false before any press.
 */
export function trackKeyboardAtPress(target: EventTarget, upNow: () => boolean, signal: AbortSignal): () => boolean {
  let atPress = false;
  target.addEventListener(
    "pointerdown",
    () => {
      atPress = upNow();
    },
    { capture: true, signal },
  );
  return () => atPress;
}

/**
 * Whether the soft keyboard was up over a terminal's field as the press that started the dictation under way began
 * (#2638). The mic takes the focus, and the keyboard with it, on that press's pointerdown, before its click starts
 * anything, so the keyboard is read as each press begins and kept from the one that started the dictation. A keyboard
 * up for another field, such as the input card's, is not the terminal's.
 */
export function useKeyboardBeforeDictation(up: boolean, dictating: boolean): RefObject<boolean> {
  const upNow = useRef(up);
  const atPress = useRef<() => boolean>(() => false);
  const before = useRef(false);
  useEffect(() => {
    upNow.current = up;
  }, [up]);
  useEffect(() => {
    const abort = new AbortController();
    atPress.current = trackKeyboardAtPress(
      document,
      () => upNow.current && inTerminal(document.activeElement),
      abort.signal,
    );
    return () => abort.abort();
  }, []);
  useEffect(() => {
    if (dictating) before.current = atPress.current();
  }, [dictating]);
  return before;
}
