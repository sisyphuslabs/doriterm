import { caretLeft, type DragState, landingLeft } from "./tab-drop-geometry.ts";

/** The landing place: the gap neighbours open, or a caret where they stay put under reduced motion. */
export function DropIndicator({ drag }: { readonly drag: DragState }) {
  const width = drag.slots[drag.from]?.width ?? 0;
  return (
    <span
      aria-hidden
      data-tab-drop-indicator
      className="pointer-events-none absolute top-1/2 h-7 -translate-y-1/2 rounded-workspace bg-hover motion-reduce:hidden"
      style={{ left: landingLeft(drag), width }}
    />
  );
}

/** Where a pane dragged onto the strip lands as a tab of its own: a hollow tab that opens the gap it will fill. */
export interface TabDropSlot {
  /** The tab the new one goes right after. */
  readonly after: string;
  readonly label: string;
}

export function DropSlot({ slot }: { readonly slot: TabDropSlot }) {
  return (
    <span
      data-tab-drop-slot
      className="motion-arrive flex h-[29px] shrink-0 items-center rounded-workspace border border-dashed border-ring bg-ring/10 px-2.5 text-[0.8rem] whitespace-nowrap text-muted-foreground [--arrive-duration:var(--duration-micro)]"
    >
      {slot.label}
    </span>
  );
}

export function DropCaret({ drag }: { readonly drag: DragState }) {
  return (
    <span
      aria-hidden
      data-tab-drop-caret
      className="pointer-events-none absolute top-1/2 hidden h-5 w-0.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-ring motion-reduce:block"
      style={{ left: caretLeft(drag) }}
    />
  );
}
