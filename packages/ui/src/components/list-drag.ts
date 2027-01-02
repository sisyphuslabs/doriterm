import { type PointerEvent as ReactPointerEvent, type RefObject, useCallback } from "react";
import { useCommittedRef } from "../lib/use-committed-ref.ts";
import { type DragShown, useDragPress } from "./drag-press.ts";
import { type ListDragState, measureRows, type RowSlot, rowLandingIndex, rowLandingTop } from "./list-drop-geometry.ts";

interface Press {
  readonly id: string;
  readonly from: number;
  readonly touch: boolean;
  readonly startY: number;
  clientY: number;
  clientX: number;
  dragging: { readonly slots: readonly RowSlot[]; readonly gap: number; readonly listTop: number } | null;
}

export interface ListDrag extends DragShown<ListDragState> {
  readonly onPointerDown: (event: ReactPointerEvent<HTMLElement>, id: string, index: number) => void;
}

export interface ListDragOptions {
  /** Gets the row and its new index; without it nothing drags. */
  readonly onMove: ((id: string, to: number) => void) | undefined;
  readonly onStart?: () => void;
  /** A held touch let go without moving: where the finger was, for the row's menu. */
  readonly onHoldRelease?: (id: string, x: number, y: number) => void;
  /**
   * Whether a release at this point may move the row. False drops it back where it came from, as a release the row's own
   * list did not take does: a row never lands in another list's rows.
   */
  readonly canDrop?: (point: { readonly clientX: number; readonly clientY: number }) => boolean;
}

/**
 * Pointer drag for a vertical list whose rows carry `data-drag-id`, the tab strip's drag on the other axis. The offset
 * follows the list's own box, so a list that scrolls under the pointer mid-drag still lands where the row is drawn.
 * A press on an element marked `data-drag-ignore` (a row's action button) never drags.
 */
export function useListDrag(
  list: RefObject<HTMLElement | null>,
  ids: readonly string[],
  options: ListDragOptions,
): ListDrag {
  const { shown, press, setDrag, setSettle, swallowNextClick, begin } = useDragPress<Press, ListDragState>(ids);
  const latest = useCommittedRef(options);

  const update = useCallback(() => {
    const current = press.current;
    const element = list.current;
    if (current === null || current.dragging === null || element === null) return null;
    const { slots, gap, listTop } = current.dragging;
    const offset = current.clientY - current.startY - (element.getBoundingClientRect().top - listTop);
    const next: ListDragState = {
      id: current.id,
      from: current.from,
      to: rowLandingIndex(slots, current.from, offset),
      offset,
      slots,
      gap,
    };
    setDrag(next);
    return next;
  }, [list, press, setDrag]);

  const finish = useCallback(
    (commit: boolean) => {
      const current = press.current;
      const last = update();
      if (current === null || last === null) return;
      const taken = commit && latest.current.canDrop?.(current) !== false;
      swallowNextClick();
      const to = taken ? last.to : last.from;
      const landed = taken ? rowLandingTop(last) : (last.slots[last.from]?.top ?? 0);
      const offset = (last.slots[last.from]?.top ?? 0) + last.offset - landed;
      setSettle({ id: last.id, offset, running: false });
      if (to !== last.from) latest.current.onMove?.(last.id, to);
    },
    [latest, press, setSettle, swallowNextClick, update],
  );

  const onPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLElement>, id: string, index: number) => {
      if (event.button !== 0 || !event.isPrimary || press.current !== null || latest.current.onMove === undefined)
        return;
      if (event.target instanceof Element && event.target.closest("[data-drag-ignore]") !== null) return;
      const { clientX, clientY } = event;
      const touch = event.pointerType === "touch";
      const current: Press = { id, from: index, touch, startY: clientY, clientY, clientX, dragging: null };
      const at = (moved: PointerEvent): void => {
        current.clientY = moved.clientY;
        current.clientX = moved.clientX;
      };
      const onScroll = (): void => void update();
      window.addEventListener("scroll", onScroll, { capture: true, passive: true });
      begin(event, current, {
        onMove: (moved) => {
          at(moved);
          const element = list.current;
          if (current.dragging === null && element !== null) {
            current.dragging = { ...measureRows(element), listTop: element.getBoundingClientRect().top };
            window.getSelection()?.removeAllRanges();
            latest.current.onStart?.();
          }
          update();
        },
        onDrop: (up) => {
          at(up);
          finish(true);
        },
        onHoldRelease: (held, x, y) => latest.current.onHoldRelease?.(held, x, y),
        onCancel: () => finish(false),
        onEnd: () => {
          window.removeEventListener("scroll", onScroll, { capture: true });
        },
      });
    },
    [begin, finish, latest, list, press, update],
  );

  return { ...shown, onPointerDown };
}
