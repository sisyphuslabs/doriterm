import { recordTiming, type TimingKind } from "./interaction-timings.ts";

/** The frame length at and above which the engine reports a long animation frame, as the entry type defines it. */
export const LONG_FRAME_MS = 50;

export interface LongFrameDependencies {
  readonly supported?: () => boolean;
  readonly hidden?: () => boolean;
  readonly observe?: (onEntries: (entries: readonly { readonly duration: number }[]) => void) => () => void;
  readonly record?: (build: string, kind: TimingKind, ms: number) => void;
}

const LOAF = "long-animation-frame";

/**
 * Keeps each long animation frame this device draws while the page is shown, on the /perf page beside the taps it may
 * have held up (#3459 M4): a tap's time says that the page was slow, a long frame says that a frame was. Where the engine
 * has no long-animation-frame entry (WebKit) nothing is observed, so "none" is never read for "not measured".
 */
export function watchLongFrames(build: string, deps: LongFrameDependencies = {}): () => void {
  const supported = deps.supported ?? (() => PerformanceObserver.supportedEntryTypes.includes(LOAF));
  if (!supported()) return () => {};
  const hidden = deps.hidden ?? (() => document.visibilityState === "hidden");
  const record = deps.record ?? recordTiming;
  const observe =
    deps.observe ??
    ((onEntries) => {
      const observer = new PerformanceObserver((list) => onEntries(list.getEntries()));
      observer.observe({ type: LOAF, buffered: false });
      return () => observer.disconnect();
    });
  let stopped = false;
  const disconnect = observe((entries) => {
    if (stopped || hidden()) return;
    for (const entry of entries) if (entry.duration >= LONG_FRAME_MS) record(build, "longFrame", entry.duration);
  });
  return () => {
    stopped = true;
    disconnect();
  };
}
