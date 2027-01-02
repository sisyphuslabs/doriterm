import type { DocState } from "@doriface/protocol/layout";
import type { MachinesRead } from "./machines.ts";
import type { TerminalsState } from "./terminals-state.ts";

export interface RosterSnapshot {
  /**
   * The terminals as of their last change of shape: a `title` or a `foreground` that keeps its directory is not one, so
   * a burst of either leaves this snapshot (and every surface that reads it) as it is (#2607). What a terminal shows
   * right now is read from `roster.live`.
   */
  readonly terminals: TerminalsState;
  readonly machines: MachinesRead;
  /** The person's machine order, read from every machine's `doriface` document as one (#2531). */
  readonly order: DocState;
  /** Counts layout documents landing: readers take each document's state from `roster.docs` as they render. */
  readonly docsLanded: number;
}
