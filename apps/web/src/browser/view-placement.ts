import { type FrameTimer, nextFrame } from "../terminal/output-pacer.ts";
import type { PaneBox } from "./browser-bridge.ts";

/** Where a pane's native view goes: over its box, or off the window. */
export type Placement = { readonly kind: "show"; readonly box: PaneBox } | { readonly kind: "hide" };

export interface PlacementInput {
  readonly shown: boolean;
  /** A dialog, menu or popover is open over the page. */
  readonly covered: boolean;
  /** A divider drag is resizing the pane: its still image stands in for the view until the drag ends (#3395). */
  readonly held: boolean;
  readonly box: PaneBox;
}

export function placementOf({ shown, covered, held, box }: PlacementInput): Placement {
  if (!shown || covered || held || box.width === 0 || box.height === 0) return { kind: "hide" };
  return { kind: "show", box: { x: box.x, y: box.y, width: box.width, height: box.height } };
}

const samePlacement = (a: Placement | null, b: Placement): boolean => {
  if (a === null || a.kind !== b.kind) return false;
  if (a.kind === "hide" || b.kind === "hide") return true;
  return (["x", "y", "width", "height"] as const).every((key) => Math.round(a.box[key]) === Math.round(b.box[key]));
};

/**
 * Puts a native view where `read` says, at most once a frame and only when that changed: the view's bounds go over IPC
 * to another process, so each one sent costs a round trip the page does not wait for.
 */
export class ViewPlacer {
  readonly #read: () => Placement;
  readonly #apply: (placement: Placement) => void;
  readonly #frame: FrameTimer;
  #last: Placement | null = null;
  #cancel: (() => void) | null = null;

  constructor(read: () => Placement, apply: (placement: Placement) => void, frame: FrameTimer = nextFrame) {
    this.#read = read;
    this.#apply = apply;
    this.#frame = frame;
  }

  /** Asks for a placement on the next frame; asks made before it runs are one. */
  schedule(): void {
    if (this.#cancel !== null) return;
    this.#cancel = this.#frame(() => {
      this.#cancel = null;
      const placement = this.#read();
      if (samePlacement(this.#last, placement)) return;
      this.#last = placement;
      this.#apply(placement);
    });
  }

  dispose(): void {
    this.#cancel?.();
    this.#cancel = null;
  }
}
