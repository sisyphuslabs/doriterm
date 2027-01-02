import { useEffect, useState } from "react";

interface Edges {
  readonly start: boolean;
  readonly end: boolean;
}

/**
 * Which ends of the viewport hide content, read from two empty marks at the content's start and end: the browser reports
 * a mark leaving or entering view as the list scrolls or changes size, so a scroll reads no layout (#3180). A pixel of
 * slack keeps a fractional offset from leaving a fade at rest. Off, it watches nothing.
 */
export function useEdgeMarks(on: boolean): {
  readonly edges: Edges;
  readonly viewport: (node: HTMLDivElement | null) => void;
  readonly start: (node: HTMLDivElement | null) => void;
  readonly end: (node: HTMLDivElement | null) => void;
} {
  const [viewport, setViewport] = useState<HTMLDivElement | null>(null);
  const [start, setStart] = useState<HTMLDivElement | null>(null);
  const [end, setEnd] = useState<HTMLDivElement | null>(null);
  const [edges, setEdges] = useState<Edges>({ start: false, end: false });
  useEffect(() => {
    if (!on || viewport === null || start === null || end === null) return undefined;
    const hidden = new Map<Element, boolean>([
      [start, false],
      [end, false],
    ]);
    const seen = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) hidden.set(entry.target, !entry.isIntersecting);
        const next = { start: hidden.get(start) ?? false, end: hidden.get(end) ?? false };
        setEdges((was) => (was.start === next.start && was.end === next.end ? was : next));
      },
      { root: viewport, rootMargin: "1px 0px" },
    );
    seen.observe(start);
    seen.observe(end);
    return () => seen.disconnect();
  }, [on, viewport, start, end]);
  return { edges: on ? edges : { start: false, end: false }, viewport: setViewport, start: setStart, end: setEnd };
}
