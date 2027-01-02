import { type PointerEvent, type RefObject, useEffect, useRef, useState } from "react";
import { useSurface } from "../interaction.tsx";
import { type SplitDir, clampShares, dragShares, paneMinFractions, roundShares, sameShares } from "./sizes.ts";
import { type DragState, savedShares, splitMemoryOf } from "./split-memory.ts";

/** What a handle between two panes tells of the pointer on it; `at` is the pane in front of it. */
export interface SplitHandles {
  readonly begin: (at: number, event: PointerEvent<HTMLDivElement>) => void;
  readonly move: (at: number, event: PointerEvent<HTMLDivElement>) => void;
  readonly end: (at: number, event: PointerEvent<HTMLDivElement>) => void;
  readonly cancel: (at: number, event: PointerEvent<HTMLDivElement>) => void;
  /** Back to the sizes the program gave. */
  readonly reset: () => void;
}

/**
 * The share each pane has, as the program gave it (`initial`) or as the person dragged it since. What they dragged is
 * kept under `identity` for as long as the program gives the same sizes.
 */
export function useSplitDrag({
  id,
  identity,
  initial,
  count,
  dir,
  minProp,
}: {
  readonly id: string;
  readonly identity: string;
  readonly initial: readonly number[];
  readonly count: number;
  readonly dir: SplitDir;
  readonly minProp: unknown;
}): {
  readonly shares: readonly number[];
  /** The handle held now. */
  readonly held: number | null;
  readonly boxRef: RefObject<HTMLDivElement | null>;
  readonly handles: SplitHandles;
} {
  const surface = useSurface();
  const sizesKey = JSON.stringify(initial);
  const memory = splitMemoryOf(surface?.send);
  const [dragged, setDragged] = useState<{
    readonly identity: string;
    readonly sizesKey: string;
    readonly shares: readonly number[];
  } | null>(() => {
    const saved = savedShares(memory, identity, sizesKey);
    return saved === undefined ? null : { identity, sizesKey, shares: saved };
  });
  const [held, setHeld] = useState<number | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const boxRef = useRef<HTMLDivElement | null>(null);
  const sourceRef = useRef({ identity, sizesKey });
  const shares =
    dragged !== null && dragged.identity === identity && dragged.sizesKey === sizesKey ? dragged.shares : initial;

  useEffect(() => {
    const source = sourceRef.current;
    if (source.identity === identity && source.sizesKey === sizesKey) return;
    sourceRef.current = { identity, sizesKey };
    memory.delete(source.identity);
    const saved = savedShares(memory, identity, sizesKey);
    if (saved === undefined) {
      memory.delete(identity);
      setDragged(null);
    } else {
      setDragged({ identity, sizesKey, shares: saved });
    }
  }, [identity, sizesKey, memory]);

  const remember = (next: readonly number[]): void => {
    memory.set(identity, { sizesKey, shares: next });
    setDragged({ identity, sizesKey, shares: next });
  };

  const dragContext = (): { readonly span: number; readonly mins: readonly number[] } | null => {
    const box = boxRef.current;
    if (box === null) return null;
    const rect = box.getBoundingClientRect();
    const span = dir === "row" ? rect.width : rect.height;
    if (span <= 0) return null;
    const computed = getComputedStyle(box);
    const cellWidth = Number.parseFloat(computed.getPropertyValue("--sf-cw")) || 8;
    const lineHeight = Number.parseFloat(computed.getPropertyValue("--sf-lh")) || 17;
    return { span, mins: paneMinFractions(minProp, count, span, cellWidth, lineHeight) };
  };

  const beginDrag = (at: number, event: PointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0 || dragRef.current !== null) return;
    const context = dragContext();
    if (context === null) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    const origin = clampShares(shares, context.mins);
    dragRef.current = {
      pointerId: event.pointerId,
      at,
      startX: event.clientX,
      startY: event.clientY,
      origin,
      shares: origin,
      mins: context.mins,
      span: context.span,
    };
    setHeld(at);
    if (!sameShares(origin, shares)) remember(origin);
  };

  const moveDrag = (at: number, event: PointerEvent<HTMLDivElement>): void => {
    const drag = dragRef.current;
    if (drag === null || drag.pointerId !== event.pointerId || drag.at !== at) return;
    const offset = dir === "row" ? event.clientX - drag.startX : event.clientY - drag.startY;
    const next = dragShares(drag.origin, at, offset / drag.span, drag.mins);
    if (sameShares(next, drag.shares)) return;
    dragRef.current = { ...drag, shares: next };
    remember(next);
  };

  const endDrag = (at: number, event: PointerEvent<HTMLDivElement>): void => {
    const drag = dragRef.current;
    if (drag === null || drag.pointerId !== event.pointerId || drag.at !== at) return;
    dragRef.current = null;
    setHeld(null);
    const final = roundShares(drag.shares);
    if (!sameShares(final, roundShares(drag.origin))) {
      surface?.send({ ev: "change", id, value: final });
    }
  };

  const cancelDrag = (at: number, event: PointerEvent<HTMLDivElement>): void => {
    const drag = dragRef.current;
    if (drag === null || drag.pointerId !== event.pointerId || drag.at !== at) return;
    dragRef.current = null;
    setHeld(null);
    if (sameShares(drag.origin, initial)) {
      memory.delete(identity);
      setDragged(null);
    } else {
      remember(drag.origin);
    }
  };

  const resetSizes = (): void => {
    const context = dragContext();
    if (context === null) return;
    const target = clampShares(initial, context.mins);
    const current = clampShares(shares, context.mins);
    if (sameShares(roundShares(target), roundShares(current))) return;
    if (sameShares(target, initial)) {
      memory.delete(identity);
      setDragged(null);
    } else {
      remember(target);
    }
    surface?.send({ ev: "change", id, value: roundShares(target) });
  };

  return {
    shares,
    held,
    boxRef,
    handles: { begin: beginDrag, move: moveDrag, end: endDrag, cancel: cancelDrag, reset: resetSizes },
  };
}
