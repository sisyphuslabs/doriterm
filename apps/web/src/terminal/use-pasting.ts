import type { WTerm } from "@wterm/react";
import { useEffect, useRef } from "react";

/** The renderer writes a mouse report as it writes a key: SGR and the older `CSI M`, or urxvt's three numbers. */
export function isMouseReport(data: string): boolean {
  if (data.startsWith("\u001b[<") || data.startsWith("\u001b[M")) return true;
  return data.startsWith("\u001b[") && /^\d+;\d+;\d+M$/.test(data.slice(2));
}

/**
 * Whether the renderer is handing over a paste right now: it gives keys and pastes to the same callback, a paste inside
 * the browser's own paste event, or inside the input event of a keyboard that inserts its paste itself.
 */
export function usePasting(wt: WTerm | null): () => boolean {
  const paste = useRef<Event | null>(null);
  useEffect(() => {
    if (wt === null) return undefined;
    const note = (event: Event): void => {
      if (event.type === "paste" || (event instanceof InputEvent && event.inputType === "insertFromPaste"))
        paste.current = event;
    };
    for (const type of ["paste", "input"]) wt.element.addEventListener(type, note, true);
    return () => {
      for (const type of ["paste", "input"]) wt.element.removeEventListener(type, note, true);
    };
  }, [wt]);
  // An event has a phase only while it is being dispatched.
  return () => paste.current !== null && paste.current.eventPhase !== Event.NONE;
}
