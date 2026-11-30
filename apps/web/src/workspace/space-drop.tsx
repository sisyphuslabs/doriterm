import { cn } from "@doriface/ui";
import { createContext, type ReactNode, use, useMemo, useState } from "react";

/** Where a tab dropped on a space lands: its place among that space's tabs, or why it cannot move there. */
export type SpaceDrop =
  | { readonly kind: "lands"; readonly index: number }
  | { readonly kind: "refused"; readonly reason: string };

/** A tab dragged out of the strip over the sidebar: the spaces it cannot move to, and the space it is over. */
export interface SpaceDragState {
  readonly refused: ReadonlySet<string>;
  readonly over: { readonly space: string; readonly drop: SpaceDrop } | null;
}

interface SpaceDragContext {
  readonly state: SpaceDragState | null;
  readonly set: (state: SpaceDragState | null) => void;
}

const Context = createContext<SpaceDragContext>({ state: null, set: () => {} });

/** Holds the tab drag over the spaces, for the tab strip to drive and the space rows to show. */
export function SpaceDragProvider({ children }: { readonly children: ReactNode }) {
  const [state, set] = useState<SpaceDragState | null>(null);
  const value = useMemo(() => ({ state, set }), [state]);
  return <Context value={value}>{children}</Context>;
}

export const useSpaceDrag = (): SpaceDragContext => use(Context);

/** The space row under a point, as SpaceList marks its rows: its key and the name it shows. */
export function spaceAt(x: number, y: number): { readonly key: string; readonly name: string } | null {
  for (const element of document.elementsFromPoint(x, y)) {
    const row = element.closest<HTMLElement>("[data-space-key]");
    const key = row?.dataset["spaceKey"];
    if (row !== null && key !== undefined) return { key, name: row.dataset["spaceName"] ?? "" };
  }
  return null;
}

/** What a space row shows while a tab is dragged over the spaces: dimmed when it refuses, and under it what a drop does. */
export function spaceDropOf(state: SpaceDragState | null, key: string) {
  if (state === null) return { mark: undefined, note: null };
  const over = state.over?.space === key ? state.over.drop : null;
  const mark = state.refused.has(key) ? "refused" : over === null ? undefined : "lands";
  return { mark, note: over === null ? null : <SpaceDropNote drop={over} /> };
}

/** Under the space the tab is over: a hollow tab where it lands, or the one-line reason it cannot move there. */
function SpaceDropNote({ drop }: { readonly drop: SpaceDrop }) {
  const note = "motion-arrive ml-7 mr-1 mt-px flex min-h-(--row) items-center rounded-md px-2 text-xs";
  return drop.kind === "lands" ? (
    <div
      data-space-drop-slot
      data-slot-index={drop.index}
      className={cn(note, "border border-dashed border-ring bg-ring/10 text-muted-foreground")}
    >
      Move here as tab {drop.index + 1}
    </div>
  ) : (
    <p data-space-drop-refused role="status" className={cn(note, "text-muted-foreground")}>
      Can't move here: {drop.reason}
    </p>
  );
}
