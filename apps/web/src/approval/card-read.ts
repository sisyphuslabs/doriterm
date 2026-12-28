import {
  type ApprovalCore,
  type ApprovalMark,
  cutShort,
  drawnInPart,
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
   * The dialog, as soon as it is on the page's screen, and again each time it reads differently: an agent draws it anew
   * for a narrower view. The page's terminal carries no `status_ms` (hc's status event has none), so `confirmed` is the
   * mark one read of the core makes, the one an answer checks before pressing a key; nothing when that read finds no
   * dialog or fails.
   */
  readonly drawn: (mark: ApprovalMark, confirmed: Promise<ApprovalMark | undefined>) => void;
  /** The agent drew only part of its dialog, for want of rows: a card shown before holds no longer. */
  readonly part: () => void;
  /** This wait's screen is decided: the card is up or the strip can show. */
  readonly finished: () => void;
}

/** How long after one read of the core the next may start: output that never stops does not become a stream of reads. */
export const CORE_READ_GAP_MS = 500;

const confirm = (core: ApprovalCore, address: string): Promise<ApprovalMark | undefined> =>
  readApproval(core, address).catch(() => undefined);

/**
 * Reads of the core for a dialog the page's own copy does not hold whole: one at a time, and however often it is asked
 * meanwhile, one more after it, {@link CORE_READ_GAP_MS} later.
 */
function coreReads(read: () => Promise<void>, signal: AbortSignal, wait: Pause): () => void {
  let running = false;
  let again = false;
  const run = async (): Promise<void> => {
    running = true;
    do {
      again = false;
      // oxlint-disable-next-line no-await-in-loop -- one read after the other is the point
      await read();
      // oxlint-disable-next-line no-await-in-loop -- as above
      await wait(CORE_READ_GAP_MS, signal);
    } while (again && !signal.aborted);
    running = false;
  };
  return () => {
    if (running) again = true;
    else if (!signal.aborted) void run();
  };
}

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
 * screen; one drawn later fills the card in on the write that draws it. A dialog that runs past the top of this page's
 * screen is read from the core, which has what stands above it. Stops on `signal`.
 */
export function watchCard(
  core: ApprovalCore,
  terminal: Terminal,
  screen: MirroredScreen | undefined,
  signal: AbortSignal,
  on: CardWatch,
  wait: Pause = pause,
): void {
  if (!hasPromptReader(terminal.status?.app ?? "")) return on.finished();
  if (screen === undefined) return void readOnce(core, terminal.address, signal, on);
  void watchScreen(core, terminal, screen, signal, on, wait);
}

async function watchScreen(
  core: ApprovalCore,
  terminal: Terminal,
  screen: MirroredScreen,
  signal: AbortSignal,
  on: CardWatch,
  wait: Pause,
): Promise<void> {
  /** The dialog last shown, by what it says. */
  let shown: string | undefined;
  const show = (mark: ApprovalMark, confirmed: () => Promise<ApprovalMark | undefined>): void => {
    if (mark.screen === shown) return;
    shown = mark.screen;
    on.drawn(mark, confirmed());
  };
  const ask = coreReads(
    async () => {
      const mark = await confirm(core, terminal.address);
      if (signal.aborted) return;
      if (mark !== undefined) show(mark, () => Promise.resolve(mark));
      on.finished();
    },
    signal,
    wait,
  );
  /** Whether this look decided it; otherwise the core is asked, and its answer does. */
  const look = (): boolean => {
    const text = screen.text();
    const mark = markApproval(terminal, text);
    if (mark !== undefined) show(mark, () => confirm(core, terminal.address));
    else if (waitsOnApproval(terminal) && drawnInPart(terminal.status?.app ?? "", text)) {
      shown = undefined;
      on.part();
    } else if (waitsOnApproval(terminal) && cutShort(terminal.status?.app ?? "", text)) {
      ask();
      return false;
    }
    return true;
  };
  await screen.idle(signal);
  if (signal.aborted) return;
  if (look()) on.finished();
  const stop = screen.onWritten(() => void look());
  signal.addEventListener("abort", stop, { once: true });
}
