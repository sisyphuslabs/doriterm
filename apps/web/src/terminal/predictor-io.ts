import type { DisplayMode } from "./prediction-display.ts";
import type { SuppressionRule } from "./prediction-rules.ts";
import type { PredictionScreen, PredictedCell } from "./predicted-cell.ts";

/**
 * What the predictor did, for a log (S6's `__dorifacePredictLog`). `reset` is the one a person sees: drawn cells
 * vanished because they were judged wrong. `killEpoch` drops only predictions that were never drawn.
 */
export type PredictionEvent =
  | { readonly kind: "confirmed"; readonly latencyMs: number }
  | { readonly kind: "reset" | "killEpoch"; readonly cause: "incorrect" | "expired" | "alt-screen" | "row-left" };

export interface PredictorSources {
  readonly screen: PredictionScreen;
  /** Cells one code point takes by the terminal's width table, synchronously; undefined while not yet known (P7). */
  readonly widthOf: (codepoint: string) => number | undefined;
  /** An open stream whose link is proven, with nothing queued for it (P6). */
  readonly linkReady: () => boolean;
  /** An input method is composing (P5). */
  readonly composing: () => boolean;
  readonly now: () => number;
  /** mosh's display preference; `adaptive` when absent. */
  readonly mode?: () => DisplayMode;
  /** The stream only watches (P12). */
  readonly observe?: boolean;
  readonly onEvent?: (event: PredictionEvent) => void;
}

export type Verdict =
  | { readonly kind: "predicted"; readonly cell: PredictedCell }
  | { readonly kind: "popped"; readonly rule: "P8"; readonly cell: PredictedCell }
  | { readonly kind: "refused"; readonly rule: SuppressionRule };
