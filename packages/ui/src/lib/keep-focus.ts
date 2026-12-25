import type { MouseEvent } from "react";

/** A mousedown that would move focus off the terminal would also drop the soft keyboard. */
export function keepFocus(event: MouseEvent): void {
  event.preventDefault();
}
