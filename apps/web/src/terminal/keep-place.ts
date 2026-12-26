import type { WTerm } from "@wterm/react";
import { useCallback, useEffect, useRef } from "react";
import { END_TOLERANCE_PX, fromEndOf } from "./hold-view-from-end.ts";

/** Before typing: the renderer goes to the end in these. */
const BEFORE_TYPING = ["keydown", "paste", "compositionstart", "beforeinput"] as const;
/** The reader moves the view by these; the keys are told apart below. */
const READER_MOVES = ["wheel", "touchstart", "pointerdown"] as const;
/** On the field itself, behind the renderer's own listeners there. */
const TYPED = ["keydown", "paste", "compositionstart", "compositionupdate", "compositionend", "input"] as const;

/**
 * While input is held, a key that is not sent leaves the reader where they are: they may be looking for the start of
 * their line (#5286). The renderer goes to the end within the key's own event; the view is put back before it is drawn.
 * Returns what puts it back for input the renderer hands over after its event, as it does a syllable.
 */
export function useKeepPlace(wt: WTerm | null, held: boolean): () => void {
  const place = useRef<number | null>(null);
  const putBack = useCallback((): void => {
    if (wt === null || place.current === null) return;
    if (Math.abs(wt.element.scrollTop - place.current) >= END_TOLERANCE_PX) wt.scrollViewTo(place.current);
  }, [wt]);
  useEffect(() => {
    if (wt === null || !held) return undefined;
    const { element } = wt;
    const field = element.querySelector("textarea");
    // Text went into the field: the browser scrolls it into view with the next frame, which is not the reader's doing.
    let reveals = false;
    const note = (): void => {
      place.current = fromEndOf(element) === 0 ? null : element.scrollTop;
    };
    note();
    const controller = new AbortController();
    const { signal } = controller;
    // A scroll event comes with the next frame: until then the place is still the one before the renderer's jump.
    element.addEventListener("scroll", () => (reveals && place.current !== null ? putBack() : note()), {
      signal,
      passive: true,
    });
    for (const type of BEFORE_TYPING)
      element.addEventListener(type, () => (reveals ? undefined : note()), { signal, capture: true });
    for (const type of TYPED) field?.addEventListener(type, putBack, { signal });
    for (const type of ["beforeinput", "compositionupdate"] as const)
      element.addEventListener(type, () => (reveals = true), { signal });
    const readerMoves = (): void => {
      reveals = false;
    };
    for (const type of READER_MOVES)
      element.addEventListener(type, readerMoves, { signal, capture: true, passive: true });
    // A key that is not part of a syllable may be one that scrolls.
    element.addEventListener("keydown", (event) => event.isComposing || event.keyCode === 229 || readerMoves(), {
      signal,
      capture: true,
    });
    return () => {
      controller.abort();
      place.current = null;
    };
  }, [wt, held, putBack]);
  return putBack;
}
