import type { Page } from "@playwright/test";

/** What the page itself saw while recording: frame stamps, long animation frames and slow event durations. */
export interface ProbeRecord {
  readonly frames: readonly number[];
  readonly longFrames: readonly number[];
  readonly events: readonly { readonly interaction: number; readonly duration: number }[];
}

/**
 * Adds the in-page probe before any of the app's scripts run: every animation frame's stamp, every long animation frame
 * (Chromium; WebKit has no such entry and the runner derives long frames from the stamps there), and every event
 * timing entry at or above 16 ms (INP). Works the same on Chromium and WebKit, so both engines report frames and INP.
 */
export async function addProbe(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const probe = {
      recording: false,
      frames: [] as number[],
      longFrames: [] as number[],
      events: [] as { interaction: number; duration: number }[],
    };
    Object.assign(window, { perfProbe: probe });
    const tick = (stamp: number): void => {
      if (probe.recording) probe.frames.push(stamp);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    const observe = (type: string, options: Record<string, unknown>, take: (entry: PerformanceEntry) => void) => {
      if (!PerformanceObserver.supportedEntryTypes.includes(type)) return;
      new PerformanceObserver((list) => {
        if (probe.recording) for (const entry of list.getEntries()) take(entry);
      }).observe({ type, ...options });
    };
    observe("long-animation-frame", {}, (entry) => probe.longFrames.push(entry.duration));
    observe("event", { durationThreshold: 16 }, (entry) => {
      const interaction = Number(Reflect.get(entry, "interactionId") ?? 0);
      probe.events.push({ interaction, duration: entry.duration });
    });
  });
}

/** Starts recording (clearing what was there) or stops it; either way returns what was recorded until now. */
export const recording = (page: Page, on: boolean): Promise<ProbeRecord> =>
  page.evaluate((value) => {
    const probe = Reflect.get(window, "perfProbe") as ProbeRecord & {
      recording: boolean;
      frames: number[];
      longFrames: number[];
      events: { interaction: number; duration: number }[];
    };
    if (value) {
      probe.frames.length = 0;
      probe.longFrames.length = 0;
      probe.events.length = 0;
    }
    probe.recording = value;
    return { frames: [...probe.frames], longFrames: [...probe.longFrames], events: [...probe.events] };
  }, on);

/** Lets the page paint once more, so the frames the action caused are all in the record. */
export const nextPaint = (page: Page): Promise<void> =>
  page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => setTimeout(resolve, 0));
      }),
  );
