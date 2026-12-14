/**
 * Where render boundaries send what they caught. Empty until crash reporting starts (crash-loader.ts), so the boundaries
 * pull in no Sentry code: the SDK chunk loads only once the user has turned crash reports on.
 */
let sink: ((error: unknown) => void) | undefined;

export function setCrashSink(next: ((error: unknown) => void) | undefined): void {
  sink = next;
}

export function reportCrash(error: unknown): void {
  sink?.(error);
}
