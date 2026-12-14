import type { Page } from "@playwright/test";

/**
 * What the page itself saw while recording: frame stamps, long animation frames (null on an engine without the
 * long-animation-frame entry, so "unsupported" never reads as "none") and slow event durations.
 */
export interface ProbeRecord {
  readonly frames: readonly number[];
  readonly longFrames: readonly number[] | null;
  readonly events: readonly { readonly interaction: number; readonly duration: number }[];
}

interface Probe {
  recording: boolean;
  start(): void;
  frames: number[];
  longFrames: number[] | null;
  events: { interaction: number; duration: number }[];
}

/**
 * Adds the in-page probe before any of the app's scripts run: every animation frame's stamp while recording, every long
 * animation frame (where the engine has the entry), and every event timing entry at or above 16 ms (INP). It runs no
 * frame callback while not recording, so the page is left idle between measurements.
 */
export async function addProbe(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const hasLoaf = PerformanceObserver.supportedEntryTypes.includes("long-animation-frame");
    let ticking = false;
    const tick = (stamp: number): void => {
      if (!probe.recording) {
        ticking = false;
        return;
      }
      probe.frames.push(stamp);
      requestAnimationFrame(tick);
    };
    const probe: Probe = {
      recording: false,
      start: () => {
        if (ticking) return;
        ticking = true;
        requestAnimationFrame(tick);
      },
      frames: [],
      longFrames: hasLoaf ? [] : null,
      events: [],
    };
    Object.assign(window, { perfProbe: probe });
    if (hasLoaf) {
      new PerformanceObserver((list) => {
        if (probe.recording) for (const entry of list.getEntries()) probe.longFrames?.push(entry.duration);
      }).observe({ type: "long-animation-frame" });
    }
    if (PerformanceObserver.supportedEntryTypes.includes("event")) {
      new PerformanceObserver((list) => {
        if (!probe.recording) return;
        for (const entry of list.getEntries())
          probe.events.push({
            interaction: Number(Reflect.get(entry, "interactionId") ?? 0),
            duration: entry.duration,
          });
      }).observe({ type: "event", durationThreshold: 16 } as PerformanceObserverInit);
    }
  });
}

/** Starts recording (clearing what was there) or stops it; either way returns what was recorded until now. */
export const recording = (page: Page, on: boolean): Promise<ProbeRecord> =>
  page.evaluate((value) => {
    const probe = Reflect.get(window, "perfProbe") as Probe;
    if (value) {
      probe.frames.length = 0;
      if (probe.longFrames !== null) probe.longFrames.length = 0;
      probe.events.length = 0;
    }
    probe.recording = value;
    if (value) probe.start();
    return {
      frames: [...probe.frames],
      longFrames: probe.longFrames === null ? null : [...probe.longFrames],
      events: [...probe.events],
    };
  }, on);

/** Lets the page paint once more, so the frames the action caused are all in the record. */
export const nextPaint = (page: Page): Promise<void> =>
  page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => setTimeout(resolve, 0));
      }),
  );
