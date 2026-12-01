import { useEffect, useRef, useState, useSyncExternalStore } from "react";

const REDUCED = "(prefers-reduced-motion: reduce)";

function subscribeReduced(onChange: () => void): () => void {
  const query = matchMedia(REDUCED);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

/** The landing's Pause control sets data-motion="paused" on this frame's root (frame-message.ts). */
function subscribePaused(onChange: () => void): () => void {
  const watch = new MutationObserver(onChange);
  watch.observe(document.documentElement, { attributes: true, attributeFilter: ["data-motion"] });
  return () => watch.disconnect();
}

/** A frozen time from the URL (`?t=4200`): the scene at that moment, for stills and captures. */
export function frozenAt(search: string): number | null {
  const value = new URLSearchParams(search).get("t");
  if (value === null || !/^\d+$/.test(value)) return null;
  return Number(value);
}

export interface SceneClock {
  /** Scene time within the loop, in ms, quantised to 100 ms. */
  readonly ms: number;
  /** Counts the loops, so a scene can remount and play from the start. */
  readonly cycle: number;
}

/**
 * One virtual clock per scene (the omo.dev DAG playback): it advances only while at least 40% of the frame is on the
 * landing's screen, the tab is shown and the page's motion is not paused. Reduced motion never starts it and shows the
 * scene's still, the moment that says what the scene is about (its last moment unless `stillMs` names one); `?t=`
 * holds it at a given time.
 */
export function useSceneClock(loopMs: number, stillMs = loopMs - 100): SceneClock {
  const reduced = useSyncExternalStore(subscribeReduced, () => matchMedia(REDUCED).matches);
  const paused = useSyncExternalStore(subscribePaused, () => document.documentElement.dataset["motion"] === "paused");
  const [frozen] = useState(() => frozenAt(location.search));
  const [visible, setVisible] = useState(false);
  const [shown, setShown] = useState(() => document.visibilityState !== "hidden");
  const [clock, setClock] = useState<SceneClock>({ ms: 0, cycle: 0 });
  const elapsed = useRef(0);

  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => setVisible(entries.some((e) => e.intersectionRatio >= 0.4)),
      {
        threshold: [0, 0.4, 1],
      },
    );
    observer.observe(document.documentElement);
    const onVisibility = () => setShown(document.visibilityState !== "hidden");
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  const playing = frozen === null && !reduced && !paused && visible && shown;
  useEffect(() => {
    if (!playing) return undefined;
    let frame = 0;
    let last = performance.now();
    const tick = (now: number) => {
      elapsed.current += now - last;
      last = now;
      const cycle = Math.floor(elapsed.current / loopMs);
      const ms = Math.floor((elapsed.current % loopMs) / 100) * 100;
      setClock((previous) => (previous.ms === ms && previous.cycle === cycle ? previous : { ms, cycle }));
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing, loopMs]);

  if (frozen !== null) return { ms: Math.min(frozen, loopMs - 1), cycle: 0 };
  if (reduced) return { ms: stillMs, cycle: 0 };
  return clock;
}

/** The text typed so far: `text` starts at `from` ms and takes `perChar` ms a character. */
export function typed(text: string, from: number, ms: number, perChar = 45): string {
  if (ms < from) return "";
  return text.slice(0, Math.floor((ms - from) / perChar) + 1);
}

/** The last step reached: steps are start times in ms, ascending; -1 before the first. */
export function stepAt(steps: readonly number[], ms: number): number {
  let at = -1;
  for (const [index, start] of steps.entries()) if (start <= ms) at = index;
  return at;
}

/** The lines shown so far, when each line has its own start time. */
export function linesUntil<T>(lines: readonly (readonly [number, T])[], ms: number): readonly T[] {
  return lines.filter(([start]) => start <= ms).map(([, line]) => line);
}
