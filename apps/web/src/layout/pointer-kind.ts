/** What the person last pointed with, as the event said (`PointerEvent.pointerType`). */
export type PointerKind = "mouse" | "touch" | "pen";

const isPointerKind = (kind: string): kind is PointerKind => kind === "mouse" || kind === "touch" || kind === "pen";

let last: PointerKind | null = null;

/**
 * Feel follows the input of each event, not the device (#3459 P1, design 3.2): an iPad with a trackpad has a coarse
 * primary pointer yet hovers, and a touchscreen laptop has a fine one yet is tapped with a finger. The root carries the
 * last pointer's kind as `data-pointer`, which the `hover:` variant reads (tokens.css), written only when it changes. A
 * finger's pointerdown comes before the mouse events a tap is followed by, so a tapped row never takes a hover fill.
 */
export function watchPointerKind(root: HTMLElement): void {
  const note = (event: PointerEvent): void => {
    const kind = event.pointerType;
    if (kind === last || !isPointerKind(kind)) return;
    last = kind;
    root.dataset["pointer"] = kind;
  };
  const options = { capture: true, passive: true } as const;
  addEventListener("pointerdown", note, options);
  addEventListener("pointermove", note, options);
}

/** The kind of the last pointer event; null before any. */
export const lastPointerKind = (): PointerKind | null => last;
