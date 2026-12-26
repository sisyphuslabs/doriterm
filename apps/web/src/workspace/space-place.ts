import { type EntrySpot, findSpace } from "@doriface/protocol/layout";
import { spaceIdOfKey, spaceKey } from "../layout/view.ts";
import type { MachineLayout } from "./use-layout-docs.ts";

/** A listed space's place: its machine's layout, that space's id in that machine's document, and its spot (#5388). */
export interface SpacePlace {
  readonly layout: MachineLayout;
  readonly space: string;
  readonly spot: EntrySpot;
}

/**
 * The layout holding listed space `id` (a `spaceKey`), and that space's id and spot in it; undefined when no document
 * lists it, or `spot` (the picked entry) no longer names one there (#5388).
 */
export function spacePlace(layouts: readonly MachineLayout[], id: string, spot?: EntrySpot): SpacePlace | undefined {
  const spaceId = spaceIdOfKey(id);
  for (const layout of layouts) {
    const { doc } = layout;
    if (doc === null) continue;
    if (spot !== undefined) {
      const found = findSpace(doc, spaceId, spot);
      if (found !== null && spaceKey(layout.machineId, found.space.id) === id)
        return { layout, space: found.space.id, spot: found.spot };
      continue;
    }
    const found = findSpace(doc, spaceId);
    if (found !== null && spaceKey(layout.machineId, found.space.id) === id)
      return { layout, space: found.space.id, spot: found.spot };
  }
  return undefined;
}
