import type { ReactNode } from "react";
import type { DspNode } from "./document.ts";

/** What a kind that holds other nodes gets: itself, and how to draw those. The table of kinds stays out of its imports. */
export interface Drawn {
  readonly node: DspNode;
  readonly view: (nodes: readonly DspNode[]) => ReactNode;
}
