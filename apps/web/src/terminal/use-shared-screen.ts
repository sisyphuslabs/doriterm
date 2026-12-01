import type { WTerm } from "@wterm/react";
import { useEffect } from "react";
import { shareScreen } from "./mirrored-screens.ts";
import type { OutputPacer } from "./output-pacer.ts";
import { screenText } from "./screen-text.ts";

/** Resolves once the pacer has written what it holds, or as `signal` aborts. */
function idleOf(pacer: OutputPacer, signal?: AbortSignal): Promise<void> {
  if (!pacer.busy || signal?.aborted === true) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      stop();
      signal?.removeEventListener("abort", done);
      resolve();
    };
    const stop = pacer.onWrite(() => {
      if (!pacer.busy) done();
    });
    signal?.addEventListener("abort", done, { once: true });
  });
}

/** Shares this view's screen for `address` (mirrored-screens.ts) while its grid is up. */
export function useSharedScreen(address: string, wt: WTerm | null, pacer: OutputPacer): void {
  useEffect(() => {
    if (wt === null) return undefined;
    return shareScreen(address, {
      text: () => screenText(wt),
      cursorRow: () => wt.bridge?.getCursor().row,
      idle: (signal) => idleOf(pacer, signal),
      onWritten: (listener) => pacer.onWrite(listener),
    });
  }, [address, wt, pacer]);
}
