import type { TerminalPort } from "./terminal-port.ts";
import type { StreamClose, TerminalStream } from "@doriface/client";
import type { RefObject } from "react";
import type { HeldEntry, HeldInput } from "./held-input.ts";
import type { TerminalInput } from "./terminal-view-props.ts";

export interface TerminalInputPath {
  /**
   * Input not written yet: typed while no stream was open (attaching, or the connection dropped), sent to the next stream
   * in order, or while a wake proved the link, sent to the same stream once it answers (#1370).
   */
  readonly pending: RefObject<HeldEntry[]>;
  /** What waited is gone unwritten (HeldInput.lost). */
  readonly lost: HeldInput["lost"];
  /**
   * The terminal's own answers to a program (query replies), as the renderer marks them: sent in order
   * with what is typed, as is, and never taken for the person typing (#2794).
   */
  readonly answered: (data: string) => void;
  /** Input typed into the renderer, rewritten as the host asks (latched phone modifiers). */
  readonly typedInto: (data: string) => void;
  /** Input from outside the renderer (the phone's keys, a bound key). */
  readonly typed: (data: TerminalInput) => void;
  /** Several lines the person confirmed in the paste dialog. */
  readonly pasted: (text: string) => void;
  /** Input from a bound key known only once `data` settles; what is typed meanwhile reaches the program after it. */
  readonly typedLater: (data: Promise<TerminalInput | null>) => void;
  /**
   * Input answering a bound key some time after it, as the person goes on typing (Paste image's late ^V): written in
   * order, and a syllable still composing in the field is left alone, unlike `typed`, which would end it (#1938).
   */
  readonly typedLate: (data: TerminalInput) => void;
  /** Files sent to the terminal's machine, their paths pasted there. */
  readonly pasteFiles: TerminalPort["pasteFiles"];
  /** The connection ended: the last input may not have arrived (HeldInput.ended). */
  readonly connectionEnded: () => void;
  /** The program is lost, and its terminal may get another one (HeldInput.programLost). */
  readonly programLost: () => void;
  /** The person's answer to the notice of held input (HeldInput.typeOn). */
  readonly typeOn: () => void;
  readonly interruptAndTypeOn: () => void;
  /** Hands what waits to the stream that has just opened, typed keys only while they are fresh. */
  readonly drainTo: (stream: TerminalStream) => void;
  /** This view's stream ended with the view still here: a host may have refused what was typed, or not have it all. */
  readonly streamEnded: (stream: TerminalStream, close: StreamClose) => void;
  /** Input sent now would be written at once (the predictor's P6). */
  readonly linkReady: () => boolean;
}
