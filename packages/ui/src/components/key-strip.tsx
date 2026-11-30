import { type ReactNode, type UIEvent, useCallback, useEffect, useRef, useState } from "react";

export interface KeyStripProps {
  readonly children: ReactNode;
  /** Told of every scroll, so a bubble over one key can close as the key moves away. */
  readonly onScroll?: (event: UIEvent<HTMLDivElement>) => void;
}

/** The same edge fades the tab strip draws (tab-bar.tsx): a side fades only while keys sit past it. */
const FADES = [
  "data-overflow-start:[mask-image:linear-gradient(to_right,transparent,black_16px)]",
  "data-overflow-end:[mask-image:linear-gradient(to_right,black_calc(100%-16px),transparent)]",
  "data-overflow-start:data-overflow-end:[mask-image:linear-gradient(to_right,transparent,black_16px,black_calc(100%-16px),transparent)]",
].join(" ");

/** Which ends of the scroller hide keys; a pixel of slack keeps a fractional width from leaving a fade at rest. */
function useOverflow(): [{ start: boolean; end: boolean }, (element: HTMLDivElement | null) => void, () => void] {
  const node = useRef<HTMLDivElement | null>(null);
  const [edges, setEdges] = useState({ start: false, end: false });
  const measure = useCallback((): void => {
    const element = node.current;
    if (element === null) return;
    const start = element.scrollLeft > 1;
    const end = element.scrollLeft + element.clientWidth < element.scrollWidth - 1;
    setEdges((was) => (was.start === start && was.end === end ? was : { start, end }));
  }, []);
  const ref = useCallback((element: HTMLDivElement | null) => {
    node.current = element;
  }, []);
  useEffect(() => {
    const element = node.current;
    if (element === null) return undefined;
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    for (const child of element.children) observer.observe(child);
    return () => observer.disconnect();
  }, [measure]);
  return [edges, ref, measure];
}

/**
 * The bar's one scrolling row of keys: a free swipe with the platform's own momentum, no pages and no snapping, the
 * scrollbar hidden, and a fade at each end that still has keys past it. The scroller keeps the slot name the keys always
 * had, so a key is found the same way as before.
 */
export function KeyStrip({ children, onScroll }: KeyStripProps) {
  const [edges, ref, measure] = useOverflow();
  return (
    <div
      ref={ref}
      data-slot="terminal-keys-scroll"
      data-overflow-start={edges.start ? "" : undefined}
      data-overflow-end={edges.end ? "" : undefined}
      onScroll={(event) => {
        measure();
        onScroll?.(event);
      }}
      className={`flex h-11 min-w-0 flex-1 items-center overflow-x-auto overscroll-x-contain px-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden ${FADES}`}
    >
      {children}
    </div>
  );
}
