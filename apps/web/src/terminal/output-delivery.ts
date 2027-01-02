import type { TerminalStream } from "@doriface/client";
import type { SizeControlNotice } from "@doriface/protocol";
import { terminalConfigStore } from "../ghostty/config-store.ts";
import { rendererOptions } from "../ghostty/render-options.ts";
import { CreditCoalescer } from "./credit-coalescer.ts";
import { CursorResets } from "./cursor-reset.ts";
import type { Backfill } from "./history-backfill.ts";
import type { OutputPacer } from "./output-pacer.ts";
import type { RepaintLines } from "./repaint-lines.ts";

const encoder = new TextEncoder();
const cursorShape = (): Uint8Array => encoder.encode(rendererOptions(terminalConfigStore.config).cursorSequence);

interface OutputView {
  readonly pacer: OutputPacer;
  /** Whether the attach that opened the stream still owns the pane. */
  readonly owns: () => boolean;
  /** Whether the stream is the pane's open one: only then does it take credit. */
  readonly open: () => boolean;
  readonly size: (notice: SizeControlNotice) => void;
  /** Output as it arrives live, before it is drawn; never what a repaint draws again. */
  readonly live: (bytes: Uint8Array) => void;
}

/** A reattach that keeps its scrollback: its output waits until what scrolled off meanwhile is written (#2033, #3655). */
export interface PendingHistory {
  readonly history: Promise<Backfill>;
  readonly repaint: RepaintLines;
  /** Whether the repaint was drawn for another grid than the view's. */
  readonly otherGrid: () => boolean;
  /** Runs `paint` with the view at the repaint's grid, then puts the view's own back. */
  readonly repaintAt: (paint: () => void) => void;
  /** Writes the history found and begins the replay's hold. */
  readonly begin: (found: Backfill) => void;
}

export interface OutputDelivery {
  /** Output still waits for the history read, and may never be drawn if the stream closes now. */
  readonly holding: boolean;
  /** The stream closed: nothing more is credited to it, and a repaint it was bringing never ends. */
  readonly close: () => void;
}

/** `credited`: the stream already had its credit back for these bytes (read while the repaint was collected). */
type Waiting = { readonly bytes: Uint8Array; readonly credited: boolean } | { readonly notice: SizeControlNotice };

/**
 * One stream's output in the order it came, from its frames to the pacer: DATA, SIZE_CONTROL notices, the default cursor
 * shape after each reset, and the credit owed for what the stream sent.
 */
export function deliverOutput(
  attached: TerminalStream,
  view: OutputView,
  pending: PendingHistory | null,
): OutputDelivery {
  const { pacer } = view;
  const resets = new CursorResets();
  const credit = new CreditCoalescer((count) => {
    if (view.open()) attached.consumed(count);
  });
  const stopCreditFlush = credit.watch(pacer);
  /** A notice takes effect between the output before it and after it, as the pacer writes them (#4098). */
  const sizeTo = (notice: SizeControlNotice): void => pacer.inOrder(() => view.size(notice));
  const deliver = (bytes: Uint8Array, credited = false): void => {
    // A cursor reset (the attach replay starts with one) means the default shape: the configured cursor-style, put in
    // right after the reset, never where the chunk ends, which may be inside an image still arriving.
    const shaped = resets.insert(bytes, cursorShape);
    // The stream is owed credit for what it sent, not for the shape put in: each chunk hands back its own length.
    let owed = credited ? 0 : bytes.byteLength;
    pacer.push(shaped, (count) => {
      const due = Math.min(count, owed);
      owed -= due;
      credit.add(due);
    });
  };
  const flush = (entry: Waiting): void => {
    if ("notice" in entry) sizeTo(entry.notice);
    else deliver(entry.bytes, entry.credited);
  };

  const waiting: Waiting[] = [];
  let paintChunks = 0;
  let repaint = pending?.repaint ?? null;
  // Subscribed ahead of the output: the notice the core sends before its first paint is held with that paint.
  attached.onSizeControl((notice) => {
    if (repaint === null) sizeTo(notice);
    else waiting.push({ notice });
  });
  attached.onData((bytes) => {
    if (repaint === null) {
      view.live(bytes);
      deliver(bytes);
      return;
    }
    // The history read waits for the repaint's end (#3655), and a repaint larger than the stream's credit window only
    // comes whole when the bytes before it are credited: those are credited as they arrive, not when written. Live
    // output after the repaint waits uncredited, as before.
    const collecting = repaint.reading;
    const end = repaint.read(bytes);
    if (collecting) {
      credit.add(bytes.byteLength);
      credit.flush();
    }
    if (end === null) waiting.push({ bytes, credited: collecting });
    else {
      paintChunks = waiting.push({ bytes: bytes.subarray(0, end), credited: true });
      if (end < bytes.length) waiting.push({ bytes: bytes.subarray(end), credited: true });
    }
  });

  void pending?.history.then(async (found) => {
    // A taller view has already pulled rows out of history. Clearing it now would erase those rows and put the old,
    // shorter repaint at the top. At another width the lines wrap elsewhere than the core had them, and the rows the
    // paint names, its cursor's too, are others (#5540). Take the view's own grid after the paint, before any live bytes
    // that follow it.
    if (pending.otherGrid() && pending.repaint.reading) await pending.repaint.lines;
    if (!view.owns()) return;
    repaint = null;
    if (paintChunks > 0 && pending.otherGrid()) {
      const withPaint = waiting.splice(0, paintChunks);
      pending.repaintAt(() => {
        pending.begin(found);
        for (const entry of withPaint) if (!("notice" in entry)) deliver(entry.bytes, true);
        pacer.writePending();
      });
      // repaintAt puts the grid back as it was, so a notice that came with the paint applies after it.
      for (const entry of withPaint) if ("notice" in entry) sizeTo(entry.notice);
    } else pending.begin(found);
    for (const entry of waiting.splice(0)) flush(entry);
    return undefined;
  });

  return {
    get holding() {
      return repaint !== null;
    },
    close: () => {
      pending?.repaint.close();
      stopCreditFlush();
    },
  };
}
