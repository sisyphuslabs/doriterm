import type { EntrySpot } from "@doriface/protocol/layout";
import { createContext, useContext } from "react";

/** Closing spaces, for the sidebar: ask with the question that ends a space's tabs. */
export interface SpaceClosing {
  /** Opens the Close space question for space `id` (a `spaceKey`), and the picked entry's spot (#5388). */
  readonly ask: (id: string, spot?: EntrySpot) => void;
  /** Why space `id` cannot be closed now (its layout takes no edits, or the picked one changed), or null when it can: the menu offers it disabled. */
  readonly refusal: (id: string, spot?: EntrySpot) => string | null;
  /** That reason and what happens next, for the menu that offers Rename and Close disabled (`spaceWaiting`). */
  readonly waiting: (id: string, spot?: EntrySpot) => string | null;
}

const NOT_PROVIDED: SpaceClosing = { ask: () => undefined, refusal: () => null, waiting: () => null };

export const SpaceCloseContext = createContext<SpaceClosing>(NOT_PROVIDED);

export const useSpaceClosing = (): SpaceClosing => useContext(SpaceCloseContext);
