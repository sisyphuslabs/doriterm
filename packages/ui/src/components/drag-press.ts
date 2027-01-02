import { type PointerEvent as ReactPointerEvent, useCallback, useEffect, useRef, useState } from "react";
import { cancelNextTap, followPress, type PressHandlers } from "../lib/follow-press.ts";
import { type Settle, useSettle } from "./drag-settle.ts";
import { type ClickLatch, useClickLatch } from "./tab-drag-helpers.ts";

/** What a strip or a list draws of the drag on it. */
export interface DragShown<D> extends Pick<ClickLatch, "onClickCapture"> {
  readonly drag: D | null;
  readonly settle: Settle | null;
  /** The item a held touch has lifted, before it moves. */
  readonly lifted: string | null;
  /** Whether a touch press is under way, so the browser's own long-press menu can be kept out of it. */
  readonly touching: () => boolean;
}

interface DragPressHandlers extends Required<Pick<PressHandlers, "onMove" | "onDrop" | "onCancel" | "onEnd">> {
  /** A held touch let go without moving: where the finger was, for the item's menu. */
  readonly onHoldRelease: (id: string, x: number, y: number) => void;
}

/** One press at a time on a row of items that can be dragged along their axis, and how it ends on both of them alike. */
export function useDragPress<P extends { readonly id: string; readonly touch: boolean }, D>(ids: readonly string[]) {
  const [drag, setDrag] = useState<D | null>(null);
  const [settle, setSettle] = useSettle();
  const [lifted, setLifted] = useState<string | null>(null);
  const press = useRef<P | null>(null);
  const { arm: swallowNextClick, onClickCapture } = useClickLatch();
  const stop = useRef<() => void>(() => undefined);

  const end = useCallback(() => stop.current(), []);
  // An item that comes or goes mid-drag changes every index, so the drag gives up.
  const order = ids.join("\n");
  useEffect(() => end, [order, end]);

  const begin = useCallback(
    (event: ReactPointerEvent<HTMLElement>, current: P, handlers: DragPressHandlers) => {
      press.current = current;
      stop.current = followPress(event, {
        ...handlers,
        hold: true,
        onLift: () => setLifted(current.id),
        // Its menu opens instead of a tap on the item; the tap's mousedown would close the menu at once.
        onHoldRelease: (up) => {
          swallowNextClick();
          cancelNextTap();
          handlers.onHoldRelease(current.id, up.clientX, up.clientY);
        },
        onEnd: () => {
          handlers.onEnd();
          press.current = null;
          setDrag(null);
          setLifted(null);
        },
      });
    },
    [swallowNextClick],
  );

  const touching = useCallback(() => press.current?.touch === true, []);
  const shown: DragShown<D> = { drag, settle, lifted, touching, onClickCapture };
  return { shown, press, setDrag, setLifted, setSettle, swallowNextClick, begin };
}
