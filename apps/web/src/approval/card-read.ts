import {
  type ApprovalCore,
  type ApprovalMark,
  hasPromptReader,
  markApproval,
  readApproval,
  type Terminal,
  waitsOnApproval,
} from "@doriface/protocol";
import type { MirroredScreen } from "../terminal/mirrored-screens.ts";
import type { CardState } from "./waiting-keys.ts";

/** Waits `ms`, or less if the signal aborts first. */
export type Pause = (ms: number, signal: AbortSignal) => Promise<void>;

export const pause: Pause = (ms, signal) =>
  new Promise<void>((resolve) => {
    if (ms === 0 || signal.aborted) return resolve();
    const timer = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => (clearTimeout(timer), resolve()), { once: true });
  });

/** The screen read one wait is keyed by: a new turn on the same terminal is a new read. */
export const readKeyOf = (terminal: Terminal): string => `${terminal.address}\n${terminal.turn ?? 0}`;

/**
 * Where a terminal's card stands (#1555): up; still being read for, while this wait's screen read has not finished on an
 * agent whose dialogs this client reads (#192); or none coming. `read` is the key of the last read that finished.
 */
export function cardState(terminal: Terminal, shown: boolean, read: string | undefined): CardState {
  if (shown) return "shown";
  const reads = waitsOnApproval(terminal) && hasPromptReader(terminal.status?.app ?? "");
  return reads && read !== readKeyOf(terminal) ? "reading" : "none";
}

export interface CardWatch {
  /**
   * The dialog, as soon as it is on the page's screen. The page's terminal carries no `status_ms` (hc's status event
   * has none), so `confirmed` is the mark one read of the core makes, the one an answer checks before pressing a key;
   * nothing when that read finds no dialog or fails.
   */
  readonly drawn: (mark: ApprovalMark, confirmed: Promise<ApprovalMark | undefined>) => void;
  /** This wait's screen is decided: the card is up or the strip can show. */
  readonly finished: () => void;
}

const confirm = (core: ApprovalCore, address: string): Promise<ApprovalMark | undefined> =>
  readApproval(core, address).catch(() => undefined);

/** No copy of the screen on this page: one read of the core decides (a failed one shows the strip). */
async function readOnce(core: ApprovalCore, address: string, signal: AbortSignal, on: CardWatch): Promise<void> {
  const mark = await confirm(core, address);
  if (signal.aborted) return;
  if (mark !== undefined) on.drawn(mark, Promise.resolve(mark));
  on.finished();
}

/**
 * Watches a waiting terminal's screen for its dialog (#3269): from the page's own copy of the screen once the output
 * already received is written, then again on every batch that lands, with no timer and no round trip before the card
 * or the strip. Status and output come over one stream, so a dialog drawn before the agent said it waits is on that
 * screen; one drawn later fills the card in on the write that draws it. Stops on `signal`.
 */
export function watchCard(
  core: ApprovalCore,
  terminal: Terminal,
  screen: MirroredScreen | undefined,
  signal: AbortSignal,
  on: CardWatch,
): void {
  if (screen === undefined) return void readOnce(core, terminal.address, signal, on);
  void watchScreen(core, terminal, screen, signal, on);
}

async function watchScreen(
  core: ApprovalCore,
  terminal: Terminal,
  screen: MirroredScreen,
  signal: AbortSignal,
  on: CardWatch,
): Promise<void> {
  let found = false;
  let stop: (() => void) | undefined;
  const look = () => {
    const mark = found || signal.aborted ? undefined : markApproval(terminal, screen.text());
    if (mark === undefined) return;
    found = true;
    stop?.();
    on.drawn(mark, confirm(core, terminal.address));
  };
  await screen.idle(signal);
  if (signal.aborted) return;
  look();
  on.finished();
  if (found) return;
  stop = screen.onWritten(look);
  signal.addEventListener("abort", stop, { once: true });
}
