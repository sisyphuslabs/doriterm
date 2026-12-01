import { type ReactNode, type UIEvent, useCallback, useEffect, useState } from "react";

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

/**
 * Which ends of the scroller hide keys: a side hides keys while its outermost key is not wholly in view. The browser
 * reports that as the strip scrolls, so a swipe reads no layout (#3180); a pixel of slack keeps a fractional width from
 * leaving a fade at rest.
 */
function useOverflow(): [{ start: boolean; end: boolean }, (element: HTMLDivElement | null) => void] {
  const [node, setNode] = useState<HTMLDivElement | null>(null);
  const [edges, setEdges] = useState({ start: false, end: false });
  const ref = useCallback((element: HTMLDivElement | null) => setNode(element), []);
  useEffect(() => {
    if (node === null) return undefined;
    const hidden = new Map<Element, boolean>();
    const publish = (): void => {
      const start = hidden.get(node.firstElementChild ?? node) ?? false;
      const end = hidden.get(node.lastElementChild ?? node) ?? false;
      setEdges((was) => (was.start === start && was.end === end ? was : { start, end }));
    };
    const seen = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) hidden.set(entry.target, entry.intersectionRatio < 1);
        publish();
      },
      { root: node, rootMargin: "0px 1px", threshold: 1 },
    );
    // The keys can change (a pinned set, a layout from Settings): the observed ends follow the first and last.
    const watchEnds = (): void => {
      seen.disconnect();
      hidden.clear();
      for (const end of new Set([node.firstElementChild, node.lastElementChild])) if (end !== null) seen.observe(end);
      publish();
    };
    watchEnds();
    const keys = new MutationObserver(watchEnds);
    keys.observe(node, { childList: true });
    return () => {
      keys.disconnect();
      seen.disconnect();
    };
  }, [node]);
  return [edges, ref];
}

/**
 * The bar's one scrolling row of keys: a free swipe with the platform's own momentum, no pages and no snapping, the
 * scrollbar hidden, and a fade at each end that still has keys past it. The scroller keeps the slot name the keys always
 * had, so a key is found the same way as before.
 */
export function KeyStrip({ children, onScroll }: KeyStripProps) {
  const [edges, ref] = useOverflow();
  return (
    <div
      ref={ref}
      data-slot="terminal-keys-scroll"
      data-overflow-start={edges.start ? "" : undefined}
      data-overflow-end={edges.end ? "" : undefined}
      onScroll={onScroll}
      className={`flex h-11 min-w-0 flex-1 items-center overflow-x-auto overscroll-x-contain px-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden ${FADES}`}
    >
      {children}
    </div>
  );
}
