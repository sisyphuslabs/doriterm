import { type RefObject, useEffect, useRef, useState } from "react";
import type { Size } from "./viewer-zoom.ts";

/**
 * What `of` reads from the content box of the element the ref lands on, kept current as the pane resizes. A resize that
 * leaves that value the same renders nothing: a divider drag reports a new box every frame (#3395).
 */
export function useBoxValue<T>(of: (size: Size) => T, initial: T): [RefObject<HTMLDivElement | null>, T] {
  const ref = useRef<HTMLDivElement>(null);
  const [value, setValue] = useState<T>(initial);
  const read = useRef(of);
  read.current = of;
  useEffect(() => {
    const element = ref.current;
    if (element === null) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry !== undefined)
        setValue(read.current({ width: entry.contentRect.width, height: entry.contentRect.height }));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [ref, value];
}

const EMPTY: Size = { width: 0, height: 0 };
const whole = (size: Size): Size => size;

/** The content box of the element the ref lands on, kept current as the pane resizes. */
export const useBoxSize = (): [RefObject<HTMLDivElement | null>, Size] => useBoxValue(whole, EMPTY);
