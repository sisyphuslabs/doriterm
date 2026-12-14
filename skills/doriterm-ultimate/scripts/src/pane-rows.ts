// One pane of a window as dt.panes lists it: its address, kind, target and where it sits, read from
// every block of every tab with the kind table in pane-kinds.ts.
import type { SpaceView } from "./doc.ts";
import { rawOf, text, type Raw } from "./json.ts";
import { readBlock, type PaneKind } from "./pane-kinds.ts";
import { asNode, blocksOf } from "./pane-tree.ts";
import { idOf } from "./vendor/doriterm-layout/layout/node.ts";

/** One pane of a window: its address (`<machine>/<tab>/<pane>`), kind, target and where it sits. */
export type PaneRow = {
  readonly pane: string;
  readonly kind: PaneKind | "other";
  /** The terminal, file path, page URL, diffed path or listed folder it shows; null for Devices and Sessions. */
  readonly target: string | null;
  readonly space: string;
  readonly tab: string;
  /** Every prop as the app keeps it (zoom, page, on, mode, ...); empty for a terminal. */
  readonly props: Raw;
  /** The mod of an `other` pane. */
  readonly mod?: string;
};

export const panesIn = (machine: string, spaces: readonly SpaceView[]): readonly PaneRow[] =>
  spaces.flatMap((space) =>
    space.tabs.flatMap((tab) =>
      blocksOf(asNode(tab.raw["root"]) ?? {}).map((block): PaneRow => {
        const read = readBlock(block);
        const mod = text(rawOf(block["content"]), "mod");
        return {
          pane: `${machine}/${tab.id}/${idOf(block)}`,
          ...read,
          space: space.name,
          tab: tab.name,
          ...(read.kind === "other" && mod !== undefined ? { mod } : {}),
        };
      }),
    ),
  );
