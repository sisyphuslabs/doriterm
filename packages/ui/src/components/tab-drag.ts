import { type PointerEvent as ReactPointerEvent, type RefObject, useCallback } from "react";
import { cancelNextTap } from "../lib/follow-press.ts";
import { useCommittedRef } from "../lib/use-committed-ref.ts";
import { type DragShown, useDragPress } from "./drag-press.ts";
import { edgeScroll, edgeStep } from "./tab-drag-helpers.ts";
import { drawnOffset, type DragState, landingIndex, landingLeft, measure, type Strip } from "./tab-drop-geometry.ts";

interface Press {
  readonly id: string;
  readonly from: number;
  readonly touch: boolean;
  readonly startX: number;
  clientX: number;
  clientY: number;
  detached: boolean;
  dragging: Strip | null;
}

/** Handles a tab dragged past the strip's lower edge onto another drop surface (e.g. terminal panes). */
export interface TabDragOut {
  /** Updates the external drag at (x, y); return false to keep the drag in the strip. */
  readonly move: (id: string, x: number, y: number) => boolean;
  /** Drops the detached tab at (x, y). */
  readonly drop: (id: string, x: number, y: number) => void;
  /** Cancels the external drag when the pointer returns to the strip or the drag aborts. */
  readonly cancel: () => void;
}

export interface TabDrag extends DragShown<DragState> {
  readonly onPointerDown: (event: ReactPointerEvent<HTMLElement>, id: string, index: number) => void;
}

export interface TabDragOptions {
  /** Gets the item and its new index; without it (and without `onDragOut`) nothing drags. */
  readonly onMove: ((id: string, to: number) => void) | undefined;
  /** Runs once a press becomes a drag. */
  readonly onStart?: () => void;
  /** A held touch let go without moving: where the finger was, for the item's menu. */
  readonly onHoldRelease?: (id: string, x: number, y: number) => void;
  /** Strip container whose bottom edge separates horizontal reorder from dragging out; defaults to `list`. */
  readonly bounds?: RefObject<HTMLElement | null>;
  /** Invoked while a dragged tab is below the strip's lower edge. */
  readonly onDragOut?: TabDragOut;
}

/** Pointer drag for a horizontal strip whose items carry `data-tab-id`. */
export function useTabDrag(
  list: RefObject<HTMLElement | null>,
  ids: readonly string[],
  options: TabDragOptions,
): TabDrag {
  const { shown, press, setDrag, setLifted, setSettle, swallowNextClick, begin } = useDragPress<Press, DragState>(ids);
  const latest = useCommittedRef(options);

  const update = useCallback(() => {
    const current = press.current;
    const element = list.current;
    if (current === null || current.dragging === null || element === null) return null;
    const { slots, gap, startScroll } = current.dragging;
    const offset = current.clientX - current.startX + element.scrollLeft - startScroll;
    const next: DragState = {
      id: current.id,
      from: current.from,
      to: landingIndex(slots, current.from, offset),
      offset: drawnOffset(slots, current.from, offset),
      slots,
      gap,
    };
    setDrag(next);
    return next;
  }, [list, press, setDrag]);

  const finish = useCallback(
    (commit: boolean) => {
      const current = press.current;
      if (current?.detached) {
        const { id, clientX, clientY, touch } = current;
        current.detached = false;
        swallowNextClick();
        if (touch) cancelNextTap();
        if (commit) latest.current.onDragOut?.drop(id, clientX, clientY);
        else latest.current.onDragOut?.cancel();
        return;
      }
      const last = update();
      if (last === null) return;
      swallowNextClick();
      const to = commit ? last.to : last.from;
      const landed = commit ? landingLeft(last) : (last.slots[last.from]?.left ?? 0);
      const offset = (last.slots[last.from]?.left ?? 0) + last.offset - landed;
      setSettle({ id: last.id, offset, running: false });
      if (to !== last.from) latest.current.onMove?.(last.id, to);
    },
    [latest, press, setSettle, swallowNextClick, update],
  );

  const onPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLElement>, id: string, index: number) => {
      if (event.button !== 0 || !event.isPrimary || press.current !== null) return;
      if (latest.current.onMove === undefined && latest.current.onDragOut === undefined) return;
      if (event.target instanceof Element && event.target.closest("[data-tab-close]") !== null) return;
      const { clientX, clientY } = event;
      const touch = event.pointerType === "touch";
      const current: Press = {
        id,
        from: index,
        touch,
        startX: clientX,
        clientX,
        clientY,
        detached: false,
        dragging: null,
      };
      const at = (moved: PointerEvent): void => {
        current.clientX = moved.clientX;
        current.clientY = moved.clientY;
      };
      let frame = 0;
      const scrollEdges = (): void => {
        const element = list.current;
        if (element !== null && current.dragging !== null && !current.detached) {
          const step = edgeStep(current.clientX, element.getBoundingClientRect());
          const scroll = edgeScroll(element.scrollLeft, step, current.dragging.maxScroll);
          if (scroll !== element.scrollLeft) {
            element.scrollLeft = scroll;
            update();
          }
        }
        frame = window.requestAnimationFrame(scrollEdges);
      };
      const onMove = (moved: PointerEvent): void => {
        at(moved);
        if (current.dragging === null) {
          const element = list.current;
          if (element === null) return;
          current.dragging = measure(element);
          window.getSelection()?.removeAllRanges();
          latest.current.onStart?.();
          frame = window.requestAnimationFrame(scrollEdges);
        }
        const dragOut = latest.current.onDragOut;
        const strip = latest.current.bounds?.current ?? list.current;
        const beyond = dragOut !== undefined && strip !== null && moved.clientY > strip.getBoundingClientRect().bottom;
        if (beyond && dragOut.move(current.id, moved.clientX, moved.clientY)) {
          if (!current.detached) {
            current.detached = true;
            setDrag(null);
            setLifted(null);
          }
          return;
        }
        if (current.detached) {
          current.detached = false;
          dragOut?.cancel();
        }
        update();
      };
      begin(event, current, {
        onMove,
        onDrop: (up) => {
          at(up);
          finish(true);
        },
        onHoldRelease: (held, x, y) => latest.current.onHoldRelease?.(held, x, y),
        onCancel: () => finish(false),
        onEnd: () => {
          window.cancelAnimationFrame(frame);
          if (current.detached) latest.current.onDragOut?.cancel();
        },
      });
    },
    [begin, finish, latest, list, press, setDrag, setLifted, update],
  );

  return { ...shown, onPointerDown };
}
