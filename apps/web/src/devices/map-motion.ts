import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import type { MapItem } from "./map-model.ts";

/**
 * How many times each node's tone has changed since the map first saw it: 0 on the first sight, so only a later change
 * plays the one-shot arrival, and the count keys that animation so each change plays it once. Comparing and storing in
 * one step keeps a repeated render (StrictMode) from counting a change twice.
 */
export function useToneChanges(items: readonly MapItem[]): ReadonlyMap<string, number> {
  const seen = useRef(new Map<string, { tone: string; changes: number }>());
  return useMemo(() => {
    const changes = new Map<string, number>();
    for (const item of items) {
      const before = seen.current.get(item.id);
      const now = before === undefined ? { tone: item.tone, changes: 0 } : before;
      if (before !== undefined && before.tone !== item.tone) {
        now.tone = item.tone;
        now.changes += 1;
      }
      seen.current.set(item.id, now);
      changes.set(item.id, now.changes);
    }
    return changes;
  }, [items]);
}

const REDUCED = "(prefers-reduced-motion: reduce)";

const subscribeReduced = (onChange: () => void) => {
  const query = window.matchMedia(REDUCED);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
};

export const useReducedMotion = (): boolean =>
  useSyncExternalStore(
    subscribeReduced,
    () => window.matchMedia(REDUCED).matches,
    () => false,
  );

/**
 * Marks the map `data-paused` while it is scrolled out of view or its tab is hidden; the stylesheet then holds every CSS
 * animation in it, and its SVG's own (SMIL) packets are paused too. It writes the attribute itself, so pausing never
 * renders React.
 */
export function usePausedAway(ref: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const element = ref.current;
    if (element === null) return;
    let visible = true;
    const sync = () => {
      const paused = !visible || document.hidden;
      element.toggleAttribute("data-paused", paused);
      for (const svg of element.querySelectorAll("svg")) {
        if (paused) svg.pauseAnimations();
        else svg.unpauseAnimations();
      }
    };
    const observer = new IntersectionObserver((entries) => {
      visible = entries.at(-1)?.isIntersecting ?? visible;
      sync();
    });
    observer.observe(element);
    document.addEventListener("visibilitychange", sync);
    sync();
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", sync);
    };
  }, [ref]);
}

/** The element's content width, rounded, kept current as it resizes; 0 before the first measure. */
export function useWidth(ref: RefObject<HTMLElement | null>): number {
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const element = ref.current;
    if (element === null) return;
    const observer = new ResizeObserver((entries) => {
      const box = entries.at(-1)?.contentRect;
      if (box !== undefined) setWidth(Math.round(box.width));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);
  return width;
}
