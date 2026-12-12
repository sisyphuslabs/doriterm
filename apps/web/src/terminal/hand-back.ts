import type { FocusEvent } from "react";
import { focusInPlace } from "../workspace/focus-targets.ts";

/**
 * Gives a focus event's focus back to the element that had it, unless that sits in a pane no longer focused (focus
 * moved on while this terminal started; the focused pane takes it as it attaches), or drops it when nothing had.
 */
export function handBack(event: FocusEvent<HTMLElement>): void {
  const from = event.relatedTarget;
  const stale = from instanceof HTMLElement && from.closest('[data-focused="false"]') !== null;
  if (from instanceof HTMLElement && from.isConnected && !stale) focusInPlace(from);
  else if (event.target instanceof HTMLElement) event.target.blur();
}
