import { ShowGate, type ShowTiming } from "@doriface/ui";
import { useSyncExternalStore } from "react";

/** A networked terminal's grid held through a move shows the veil after 120 ms, so a quick nudge never flashes it. */
export const VEIL_TIMING: ShowTiming = { delayMs: 120, minMs: 0 };

/** Whether the veil over a held grid is up: grid-hold.ts holds and settles it, the view draws it. */
export class ResizeVeilState {
  #shown = false;
  readonly #listeners = new Set<() => void>();
  readonly #gate = new ShowGate(VEIL_TIMING, (shown) => {
    this.#shown = shown;
    for (const listener of this.#listeners) listener();
  });

  /** The grid is held (true), or the hold has settled (false): the veil goes at once, or never shows. */
  held(on: boolean): void {
    this.#gate.set(on);
  }

  readonly shown = (): boolean => this.#shown;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  };
}

/**
 * The veil over a networked terminal whose grid is held through a move: its own background at 40 % and what is going on,
 * in words, so a clipped grid reads as resizing rather than stuck. It takes no pointer and stays out of the accessibility
 * tree, where the separator being dragged already announces the move. It fades in as a region the layout gains does
 * (motion-arrive with opacity only, which reduced motion keeps) and is gone the moment the hold settles.
 */
export function ResizeVeil({ veil }: { readonly veil: ResizeVeilState }) {
  const shown = useSyncExternalStore(veil.subscribe, veil.shown);
  if (!shown) return null;
  return (
    <div
      aria-hidden
      data-slot="terminal-resize-veil"
      className="motion-arrive pointer-events-none absolute inset-0 z-10 flex items-center justify-center bg-term-bg/40 [--arrive-duration:var(--duration-micro)] [--arrive-from:none]"
    >
      <span className="rounded-md bg-term-bg px-2 py-0.5 text-xs text-term-fg">Resizing…</span>
    </div>
  );
}
