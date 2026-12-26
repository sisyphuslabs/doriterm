import { remoteCopy } from "./remote-copy.ts";
import type { HcConnection, StreamClose, TerminalStream } from "@doriface/client";
import { HcRpcError, machineOf, type OutputPosition, type SizeControlNotice } from "@doriface/protocol";
import { useCommittedRef, useToastManager } from "@doriface/ui";
import type { WTerm } from "@wterm/react";
import { type RefObject, useEffect, useRef, useState } from "react";
import { terminalConfigStore } from "../ghostty/config-store.ts";
import { rendererOptions } from "../ghostty/render-options.ts";
import { rosterFor } from "../roster/roster.ts";
import { CursorResets } from "./cursor-reset.ts";
import { readDisplay } from "./display.ts";
import { reattachClear, useRepaintingCore } from "./reattach-clear.ts";
import { countReattach } from "../perf/reattach-counts.ts";
import { type Backfill, backfillBytes, catchUp, leftOffOf, viewHistoryLines } from "./history-backfill.ts";
import { clearHistoryGap, noteHistoryGap } from "./history-gap-notice.ts";
import { RepaintLines } from "./repaint-lines.ts";
import { type EndHolder, fromEndOf, holdFromEnd, readerInputOn } from "./hold-view-from-end.ts";
import type { HeldEntry, HeldInput } from "./held-input.ts";
import type { KittyPngTranscoder } from "./kitty-png.ts";
import { nativeSurfacesStore } from "../dsp/native-surfaces.ts";
import type { DspSession } from "../dsp/session.ts";
import { machineLines } from "./machine-lines.ts";
import { openFailure } from "./open-failure.ts";
import { screenText } from "./screen-text.ts";
import { afterLeaving, leaveUnopened, noteLeaving } from "./leaving-attach.ts";
import { historyLinesLimit, noteViewSize, viewAttach } from "./opening-attach.ts";
import { CreditCoalescer } from "./credit-coalescer.ts";
import type { OutputPacer, ReplayOptions } from "./output-pacer.ts";
import { endFacts, type TerminalEnd, type TerminalEndFacts, terminalEnd } from "./terminal-end.ts";
import {
  type CoreAnswer,
  restartOnReattach,
  type Settled,
  settled,
  type Unsent,
  unsentReason,
} from "./terminal-settle.ts";
import { useReopenWhenMoved } from "./use-reopen-when-moved.ts";
import type { HostSize } from "./host-size.ts";

const encoder = new TextEncoder();
const cursorShape = (): Uint8Array => encoder.encode(rendererOptions(terminalConfigStore.config).cursorSequence);

/** What holds a terminal's paint: an attach replay settling (D5), or a synchronized update still coming in (#2040). */
export type PaintHold = "replay" | "update";

interface AttachSources {
  readonly connection: HcConnection;
  readonly address: string;
  readonly pid: number | null;
  readonly live: boolean;
  readonly shown: boolean;
  readonly wt: WTerm | null;
  readonly setWt: (wt: WTerm | null) => void;
  readonly stream: RefObject<TerminalStream | null>;
  readonly pending: RefObject<HeldEntry[]>;
  /** The connection ended: the last input may not have arrived (HeldInput.ended). */
  readonly connectionEnded: () => void;
  /** The program is lost, and its terminal may get another one (HeldInput.programLost). */
  readonly programLost: () => void;
  /** Hands what waits to the stream that has just opened (HeldInput.drainTo). */
  readonly drainTo: (stream: TerminalStream) => void;
  /** The stream ended while its pane is here (TerminalInputPath.streamEnded). */
  readonly streamEnded: (stream: TerminalStream, close: StreamClose) => void;
  /** What waited is gone unwritten (HeldInput.lost). */
  readonly lost: HeldInput["lost"];
  readonly pacer: OutputPacer;
  readonly output: KittyPngTranscoder;
  /** Reads the live output for a program's surfaces while the native-surfaces setting is on. */
  readonly dsp: Pick<DspSession, "read" | "reset">;
  readonly isFocused: RefObject<boolean>;
  /** The view in use takes keyboard focus once it is ready, unless a modal is open over it. */
  readonly focusWhenFree: (ready: WTerm) => void;
  readonly onEnd: ((address: string, end: TerminalEnd, facts?: TerminalEndFacts) => void) | undefined;
  readonly onEnded: (() => void) | undefined;
  /** Called as each stream (first attach or reattach) starts, before what was typed meanwhile is written to it. */
  readonly onStream?: RefObject<(() => void) | null>;
  /**
   * Notes that a replay or a synchronized update holds the paint (true) or lets it go (false), and returns whether the
   * paint is still held by either. It keeps the view's `renderingPaused` prop in step: @wterm/react applies that prop on
   * every render, so a hold set on the terminal alone is let go by the next render of the view, mid-replay.
   */
  readonly holdPaint: (hold: PaintHold, held: boolean) => boolean;
  /** When this view's grid may size the host (D1): a touch view only watching joins without taking its size. */
  readonly hostSize: HostSize;
}

/**
 * An attach's first paint holds its replay: written as it arrives with the paint held, then drawn once it has
 * settled (D5, #812). The core's first paint ends with its end mark (the win32-input mode it writes last, ESC[?9001l or
 * ESC[?9001h: packages/client/src/first-paint.ts), and the hold lets go once that mark is written, however slowly the
 * paint arrives (replay-hold.ts, #3148, #3151); a stream that does not open with a core paint is held until a quiet
 * gap, bounded by the replay caps. A view mounted anew (a phone crossing the layout breakpoint, a pane
 * opened on a terminal already running) has no screen to keep, but its replay covers the last 2,000 history lines,
 * and paced into view it walks them past the person at the bottom; held, it lands whole. A first attach that waited
 * out of view (a background tab, #1187) is held the same way, so the tab appears at the end of its history (#1588).
 * The one exception is `fresh`, the attach sent with the run that started the terminal: it has no history to walk, so
 * its first prompt is drawn as it arrives rather than after the quiet window (#1928).
 */
export function replayOnAttach(pacer: OutputPacer, options: ReplayOptions, fresh = false): void {
  if (fresh) return;
  pacer.replay(options);
}

export interface Attachment {
  /** The first attach is unanswered: the pane says it is opening, not a ready shell with nothing in it (#483). */
  readonly opening: boolean;
  /**
   * The renderer whose grid holds the core's screen: set once its first attach is answered and its replay begun, so a
   * reader that waits for the output already received (mirrored-screens.ts) never reads the blank grid before it (#3269).
   */
  readonly painted: WTerm | null;
  readonly restarting: boolean;
  readonly ended: boolean;
  /** Why attaching failed, in plain words; null once Try again clears it. */
  readonly unopened: string | null;
  readonly clearUnopened: () => void;
  /** The view's onEnd as it is now: an end acts on the tabs as they are by then. */
  readonly onEndNow: RefObject<((address: string, end: TerminalEnd, facts?: TerminalEndFacts) => void) | undefined>;
}

/** How long after an attach that its machine's line did not take the machine is asked: longer each time, up to the second. */
const AWAY_AGAIN_MS = 1_000;
const AWAY_AGAIN_MAX_MS = 30_000;

/** The core has no line to the terminal's machine. */
const isAway = (error: unknown): boolean => error instanceof HcRpcError && error.kind === "unavailable";

/** What a pane does when a connection arrives: attach, replay, settle what the core says is left, and report unsent input. */
export function useTerminalAttach(sources: AttachSources): Attachment {
  const { connection, address, pid, live, shown, wt, setWt, stream, pending, pacer, output } = sources;
  const {
    isFocused,
    focusWhenFree,
    onEnd,
    onEnded,
    onStream,
    holdPaint,
    hostSize,
    dsp,
    connectionEnded,
    programLost,
    drainTo,
    streamEnded,
    lost,
  } = sources;
  const toasts = useToastManager();
  // Read when a reattach is answered: the core's version as it is then, not when the effect last ran.
  const repaintingCore = useCommittedRef(useRepaintingCore(connection, address));
  const [restarting, setRestarting] = useState(false);
  const [ended, setEnded] = useState(false);
  /** Counts the streams the core ended with the program still running; each is re-attached by the effect below. */
  const [lostStreams, setLostStreams] = useState(0);
  const reattachedFor = useRef(0);
  /** How many attaches this view has sent. */
  const attaches = useRef(0);
  /** How often in a row its machine was not reached. */
  const refusedAway = useRef(0);
  const endHold = useRef<EndHolder | null>(null);
  const [unopened, setUnopened] = useState<string | null>(null);
  const unopenedAt = useReopenWhenMoved(address, unopened, () => {
    setWt(null);
    setUnopened(null);
  });
  const [opening, setOpening] = useState(false);
  const [painted, setPainted] = useState<WTerm | null>(null);

  const unmounted = useRef(false);
  const unsent = useRef<() => void>(() => undefined);
  /**
   * The last attach sent, settled once answered (and closed, when its view has gone by then). It owns the pane: whatever
   * an earlier one still brings (its answer, its history, why it was refused) is for a line this view has left.
   */
  const answering = useRef<{ connection: HcConnection; address: string; answered: Promise<unknown> } | null>(null);
  useEffect(
    () => () => {
      unmounted.current = true;
      // An attach still unanswered has no stream to close yet: the next view of this terminal waits for it (#2475).
      const left = answering.current;
      if (stream.current === null && left !== null) noteLeaving(left.connection, left.address, left.answered);
      void stream.current?.close();
      unsent.current();
    },
    [stream],
  );

  const attachedTo = useRef(connection);
  /** The renderer last attached: null until the first attach, which waits until the pane is shown (#1187). */
  const attachedView = useRef<WTerm | null>(null);
  const attachedBefore = useRef(false);
  /** The view the core last painted: a reattach to it keeps its history, a new one (Try again) has none to keep. */
  const paintedView = useRef<WTerm | null>(null);
  /** Where the last stream left off in the terminal's output, on a core that counts positions; null on any other. */
  const leftAt = useRef<OutputPosition | null>(null);
  const program = useRef(pid);
  // A restarted program keeps its terminal, whose own notice says it (held-notice.tsx); an ended one has no terminal
  // left to say it beside, so a toast says it.
  const reportUnsent = (why: Unsent): void => {
    if (why === "restarted") return;
    const title = why === null ? "Typed input was not sent" : `Typed input was not sent because the program ${why}`;
    toasts.add({ type: "warning", title });
  };
  /** The core's answer about this terminal over `over`, as a CoreAnswer. */
  const askCore = (over: HcConnection): Promise<CoreAnswer> =>
    over.call("terminal.get", { terminal: address }).then(
      (terminal) => ({ terminal }),
      (cause: unknown) => ({ error: cause }),
    );
  // Input still queued when this view goes away (its program restarted or ended while the line was down) was never
  // sent; say so once the core says which, unless the reattach below already did.
  useEffect(() => {
    unsent.current = () => {
      const queued = pending.current.splice(0);
      lost(queued, "left");
      const latest = attachedTo.current;
      if (queued.length === 0 || latest.closed) return;
      // A question the dropped line cannot answer still reports, without a reason.
      void askCore(latest).then((answer) => {
        const why = unsentReason(answer, program.current);
        if (why === "restarted") lost([], why);
        return reportUnsent(why);
      });
    };
  });
  // Read when the stream ends, not when it attached, so an end acts on the tabs as they are by then.
  const onEndNow = useRef(onEnd);
  useEffect(() => {
    onEndNow.current = onEnd;
  }, [onEnd]);

  /** The core ended the stream, or refused an attach, with the program not known to be over: ask it what is left. */
  const settle = (refusal: { readonly cause: unknown } | null, isCurrent: () => boolean): void => {
    void askCore(connection).then((answer) => {
      // The line dropped again: the next connection attaches anew.
      if (connection.closed || !isCurrent()) return undefined;
      const then: Record<Settled, () => void> = {
        finished: () => onEndNow.current?.(address, "finished"),
        ended: () => {
          setEnded(true);
          onEnded?.();
        },
        restarting: () => setRestarting(true),
        reattach: () => setLostStreams((count) => count + 1),
        replaced: () => undefined,
        error: () => {
          const cause = "error" in answer ? answer.error : refusal?.cause;
          const machine = machineOf(address);
          const away = machine !== undefined && isAway(cause);
          // It had opened, and keeps its picture: the pane says that its machine is away (reconnect-status.tsx).
          const waits = away && attachedBefore.current;
          if (!waits) {
            unopenedAt(address);
            setUnopened(openFailure(address, cause));
          }
          if (!away) return;
          const attempt = attaches.current;
          const later = (): void => {
            setTimeout(() => void again(), Math.min(AWAY_AGAIN_MS * 2 ** refusedAway.current, AWAY_AGAIN_MAX_MS));
            refusedAway.current += 1;
          };
          // The machine's core is asked first: a refused attach would swap this pane's words for an empty one each time.
          const again = async (): Promise<void> => {
            const over = (): boolean => connection.closed || unmounted.current || attaches.current !== attempt;
            if (over()) return;
            if (machineLines.down(connection, machine)) return void setTimeout(() => void again(), AWAY_AGAIN_MS);
            const heard = await askCore(connection);
            // Another attach has been sent since, as by "Try again".
            if (over()) return;
            if ("error" in heard && isAway(heard.error)) return later();
            if (waits) return setLostStreams((count) => count + 1);
            setWt(null);
            setUnopened(null);
          };
          later();
        },
      };
      return then[settled(answer, program.current, !attachedBefore.current, refusal !== null)]();
    });
  };
  // Waiting for a restart that will not come: the program ended (killed during the grace, or the core gave up on it).
  useEffect(() => {
    if (restarting && !live) onEndNow.current?.(address, "finished");
  }, [restarting, live, address]);

  // A new render updates the callbacks used by the next attach. Only a new connection, view or stream starts one.
  const attach = useCommittedRef((ready: WTerm): void => {
    attaches.current += 1;
    setWt(ready);
    // The same connection attaching again means the core ended this terminal's stream while the line stayed up.
    const sameConnection = attachedTo.current === connection;
    attachedTo.current = connection;
    attachedView.current = ready;
    // A test hook, as crash-probe is: a spec sets window.__dorifaceAttachLog and reads which terminal re-attached when
    // a link came back (#639). Inert in the product, where nothing sets it.
    const attachLog: unknown = Reflect.get(globalThis, "__dorifaceAttachLog");
    if (Array.isArray(attachLog)) attachLog.push(address);
    // A test hook (#2810): a spec sets window.__dorifaceTerminalScreens to an object and reads each terminal's screen as
    // its last WebGL frame drew it (or the core's, before one), text WebGL drawing keeps out of the DOM. Inert in the
    // product, where nothing sets it.
    const screens: unknown = Reflect.get(globalThis, "__dorifaceTerminalScreens");
    if (typeof screens === "object" && screens !== null) {
      let drawn: string | null = null;
      ready.onGpuDrawn(() => {
        drawn = screenText(ready);
      });
      Reflect.set(screens, address, () => drawn ?? screenText(ready));
    }
    // A test hook as above (#2033): window.__dorifaceTerminalText, an object, gets each terminal's history and screen as
    // text, lines joined as hc's terminal.read joins them. Inert in the product.
    const texts: unknown = Reflect.get(globalThis, "__dorifaceTerminalText");
    if (typeof texts === "object" && texts !== null)
      Reflect.set(texts, address, () =>
        [...viewHistoryLines(ready, Number.POSITIVE_INFINITY), screenText(ready)].join("\n"),
      );
    // wterm pins the row height it measured at mount inline, over the stylesheet's font-size-derived one; without this
    // a font-size change (zoom, Settings) keeps the old row height, so the grid gains columns but never rows.
    ready.element.style.removeProperty("--term-row-height");
    // wterm starts every grid at 80x24 and fits it later; the pty starts at the size the view renders. Every attach asks
    // for the view's own box, a watching one's included: the core gives it the pty only when no viewer is more recently
    // active, and the answer says which size the view draws at (D1, host-size.ts).
    const { cols, rows } = hostSize.asks(ready);
    noteViewSize(cols, rows);
    const display = readDisplay(ready.element);
    // A reattach after a reconnect says so: the core applies its size only once this viewer is active again.
    // A touch view only watching joins the same way, so the device in use keeps its size (D1, host-size.ts).
    // So does the first attach of a page nobody is using: a browser that only loads must not size the terminal the
    // person has in another window (#4794).
    const unused = !attachedBefore.current && !hostSize.attachDeferred() && !document.hasFocus();
    const resumed = attachedBefore.current || hostSize.attachDeferred() || unused ? { resumed: true } : {};
    // A reattach to a view the core has painted keeps the history it holds and asks for the screen alone, as hc does
    // when it reattaches a viewer on another core: 2,000 lines again played the history back, over a MiB that a slow
    // link hands over for longer than the replay's paint hold, so the view climbed through all of it (#1997). What
    // scrolled off the core's screen meanwhile is read from the core's history and added to the view's, so none of it
    // is missing (history-backfill.ts, #2033). A view on its alternate screen scrolls nothing into history. A new view
    // (Try again after a refused reattach) holds no history, so it asks for it as a first attach does.
    const keepsHistory = paintedView.current === ready;
    const history = keepsHistory ? 0 : historyLinesLimit();
    // The view's history and screen as they stand before the reattach writes anything: where it left off. The old stream's output
    // still waiting to be written is part of it: written first, so the view's place counts it and the core's history is
    // not taken twice (#2033).
    if (keepsHistory) pacer.writePending();
    const leftOff = keepsHistory && ready.bridge?.usingAltScreen() !== true ? leftOffOf(ready) : null;
    // A reattach after a reconnect keeps its screen and has the connection's own status; only a first attach says so.
    if (!attachedBefore.current) setOpening(true);
    // A view gone while it waited sends no attach of its own, which would only resize the pty to its size (#2496
    // review). An attach sent ahead with the terminal's run is still taken and closed: left open, it holds the core's
    // viewer at the gone view's size, the very bug above.
    const asked = afterLeaving(connection, address).then(() => {
      if (!unmounted.current)
        return viewAttach(connection, address, !attachedBefore.current, {
          cols,
          rows,
          display,
          history,
          ...resumed,
          name: rosterFor(connection).live.get(address)?.name,
          since: keepsHistory ? leftAt.current : null,
        });
      return leaveUnopened(connection, address, !attachedBefore.current);
    });
    const isCurrent = (): boolean => !unmounted.current && answering.current?.answered === answered;
    const answered: Promise<unknown> = asked.then<unknown, void>(
      (opened) => {
        if (opened === null) return;
        const { stream: attached, cols: askedCols, rows: askedRows, fresh, exact } = opened;
        if (!isCurrent()) return attached.close();
        setOpening(false);
        // The program restarted while the line was down: what was typed for it must not reach the new one.
        const queued = [...pending.current];
        const restart = restartOnReattach(
          attachedBefore.current,
          attached.terminal.pid,
          program.current,
          pending.current,
        );
        if (restart.close) {
          lost(queued, "restarted");
          void attached.close();
          if (restart.unsent !== null) reportUnsent(restart.unsent);
          return undefined;
        }
        stream.current = attached;
        // Which size path this view took: "on" when the core negotiated ordered size control (#4098), whose paints keep
        // soft wraps; "off" on a core without it, which repaints hard-wrapped rows.
        ready.element.dataset["sizeControl"] = attached.sizeControl ? "on" : "off";
        let catchingUp: Promise<Backfill> | null = null;
        // Ask for history before sending the view's latest size. The read may still race output (#3655) or a
        // resize, so match it against the first paint at the size in the attach reply, even if the stream resizes.
        const writeBack = (found: Backfill): void => {
          if (unmounted.current) return;
          const lines = "lines" in found ? found.lines : [];
          ready.write(reattachClear(repaintingCore.current) + backfillBytes(lines, ready.bridge?.getRows() ?? rows));
          if (found.kind === "gap") noteHistoryGap(address, sameConnection ? "stream" : "reconnect");
          countReattach(found);
        };
        // Exact resumes continue the stream without clearing the screen or backfilling its history.
        let repaint: RepaintLines | null = null;
        if (attachedBefore.current && keepsHistory && leftOff !== null && !exact) {
          repaint = new RepaintLines(attached.terminal);
          catchingUp = catchUp(connection, address, leftOff, repaint.lines);
        }
        // A watching view draws at the pty's grid (D1), before its first paint; later changes come from the stream's
        // SIZE_CONTROL notices where the attach negotiated them (#4098), else from the core's size events (usePtySize). The roster holds the newest size this page has heard: hc writes the size events an attach
        // causes ahead of its answer, and one heard since, as another viewer leaving, is newer than the answer (#2390).
        // A reattach says whether this view is the one in use, as does a first attach that joined without the size.
        const heard = rosterFor(connection).live.get(address);
        const inUse = isFocused.current && document.hasFocus() && ready.element.contains(document.activeElement);
        const reattach = attachedBefore.current || unused ? (inUse ? "in use" : "background") : null;
        hostSize.attached(attached, ready, {
          asked: { cols: askedCols, rows: askedRows },
          size: heard === undefined ? attached.size : { cols: heard.cols, rows: heard.rows },
          reattach,
        });
        // Reattached after a reconnect: the core repaints the screen, and the history above it stays as the view holds it
        // (#1997). The view clears its screen first, so the repaint's ESC[2J has no marked prompt to scroll into history.
        if (attachedBefore.current) {
          // Read the reader's place before the repaint (#1393).
          const fromEnd = fromEndOf(ready.element);
          // The repaint's first write would follow the output down: a reader who is away stays away until they scroll
          // or type.
          if (fromEnd > 0) ready.holdScrollAway();
          // An exact resume continues the old stream byte for byte: what the old one delivered, written or still paced,
          // is all counted in the position it named, so none of it is dropped and nothing is cleared or read back.
          if (!exact) {
            pacer.drop();
            output.reset();
          }
          // What scrolled off the core's screen meanwhile goes into the kept history before the repaint (#2033); only a
          // range the core no longer holds is said to be missing. The core's history is read once the attach is
          // answered: by then the core has taken this view's size (a core with no viewer runs at its own, taller one),
          // so what its history holds is exactly what the repaint leaves out. The repaint and anything after it wait,
          // with the old screen still drawn, until the history is written.
          if (exact) countReattach({ kind: "none" });
          else if (keepsHistory && leftOff === null) ready.write(reattachClear(repaintingCore.current));
          // The repaint lands where the reader was: at the end for one who was following, in history for one who was not.
          endHold.current?.stop();
          // Only the reader's own input lets go early: on the terminal or what overlays it, its scrollbar included.
          const reader = readerInputOn(ready.element.parentElement ?? ready.element);
          endHold.current = holdFromEnd(ready.element, pacer, fromEnd, reader);
        }
        // A view attached anew, a first attach included (a phone opens the terminal again as a new view), has its
        // history played back: nothing it shows is missing any more (#2279 review).
        if (!keepsHistory) clearHistoryGap(address);
        attachedBefore.current = true;
        refusedAway.current = 0;
        paintedView.current = ready;
        setPainted(ready);
        // Every attach's first paint is its replay: written as it arrives with the paint held, then drawn once it has
        // settled, so a view mounted anew, or a tab first attached when switched to, does not walk its history past the
        // person (D5, #812, #1588). A terminal this page just started (`fresh`) is the exception: see replayOnAttach.
        // A reattach reading back what scrolled off (#2033) begins its replay once that is written: its hold then covers
        // the cleared screen, the lines read back and the repaint together, as it covers the clear and the repaint of a
        // reattach without one. Begun at the answer, the hold could settle on no bytes while the read went on, and the
        // cleared screen be drawn alone before the repaint (#1997, D5).
        const replay = (): void =>
          replayOnAttach(
            pacer,
            {
              srtt: () => connection.rtt?.srtt,
              hold: (held) => ready.setRenderingPaused(holdPaint("replay", held)),
            },
            fresh,
          );
        if (catchingUp === null) replay();
        // The terminal is paused at once, not at the view's next render: wterm's own hold of the update may run out first.
        pacer.holdSynchronized((held) => ready.setRenderingPaused(holdPaint("update", held)));
        onStream?.current?.();
        const resets = new CursorResets();
        const creditReturn = new CreditCoalescer((count) => {
          if (stream.current === attached) attached.consumed(count);
        });
        const stopCreditFlush = creditReturn.watch(pacer);
        const credit = (count: number): void => {
          creditReturn.add(count);
        };
        const waiting: (
          { readonly bytes: Uint8Array; readonly credited: boolean } | { readonly notice: SizeControlNotice }
        )[] = [];
        /** A SIZE_CONTROL notice takes effect between the output before it and after it, as the pacer writes them (#4098). */
        const sizeTo = (notice: SizeControlNotice): void =>
          pacer.inOrder(() => hostSize.ptySized(attached, ready, notice, notice.leads));
        const flush = (entry: (typeof waiting)[number]): void => {
          if ("notice" in entry) sizeTo(entry.notice);
          else deliver(entry.bytes, entry.credited);
        };
        /** `credited`: the stream already had its credit back for these bytes (read while the repaint was collected). */
        const deliver = (bytes: Uint8Array, credited = false): void => {
          // A cursor reset (the attach replay starts with one) means the default shape: the configured cursor-style,
          // put in right after the reset, never where the chunk ends, which may be inside an image still arriving.
          const shaped = resets.insert(bytes, cursorShape);
          // The stream is owed credit for what it sent, not for the shape put in: each chunk hands back its own length.
          let owed = credited ? 0 : bytes.byteLength;
          pacer.push(shaped, (count) => {
            const due = Math.min(count, owed);
            owed -= due;
            credit(due);
          });
        };
        let paintChunks = 0;
        // Subscribed ahead of the output: the notice the core sends before its first paint is held with that paint.
        attached.onSizeControl((notice) => {
          if (catchingUp === null) sizeTo(notice);
          else waiting.push({ notice });
        });
        const clipboard = remoteCopy(
          ready,
          () => stream.current === attached && isFocused.current && !unmounted.current,
          toasts,
        );
        attached.onData((bytes) => {
          if (catchingUp === null) {
            clipboard.read(bytes);
            // Read before the bytes reach the renderer, so a hello is answered as early as this side can answer it.
            if (nativeSurfacesStore.value) dsp.read(bytes);
            deliver(bytes);
          } else {
            // The catch-up waits for the repaint's end (#3655), and a repaint larger than the stream's credit window only
            // comes whole when the bytes before it are credited: those are credited as they arrive, not when written.
            // Live output after the repaint waits uncredited, as before.
            const collecting = repaint?.reading === true;
            const end = repaint?.read(bytes) ?? null;
            if (collecting) {
              creditReturn.add(bytes.byteLength);
              creditReturn.flush();
            }
            if (end === null) waiting.push({ bytes, credited: collecting });
            else {
              paintChunks = waiting.push({ bytes: bytes.subarray(0, end), credited: true });
              if (end < bytes.length) waiting.push({ bytes: bytes.subarray(end), credited: true });
            }
          }
        });
        void catchingUp?.then(async (found) => {
          // A taller view has already pulled rows out of history. Clearing it now would erase those rows and
          // put the old, shorter repaint at the top. Grow after the paint, before any live bytes that follow it.
          if (ready.rows > attached.terminal.rows && repaint?.reading) await repaint.lines;
          if (!isCurrent()) return;
          catchingUp = null;
          const begin = (): void => {
            writeBack(found);
            replay();
          };
          if (paintChunks > 0 && ready.rows > attached.terminal.rows) {
            const withPaint = waiting.splice(0, paintChunks);
            hostSize.repaintAt(ready, attached.terminal, () => {
              begin();
              for (const entry of withPaint) if (!("notice" in entry)) deliver(entry.bytes, true);
              pacer.writePending();
            });
            // repaintAt puts the grid back as it was, so a notice that came with the paint applies after it.
            for (const entry of withPaint) if ("notice" in entry) sizeTo(entry.notice);
          } else begin();
          for (const entry of waiting.splice(0)) flush(entry);
          return undefined;
        });
        attached.onClose((close) => {
          clipboard.close();
          dsp.reset();
          repaint?.close();
          stopCreditFlush();
          if (stream.current === attached) {
            // Output still waiting for the history read is counted in the position and may never be drawn.
            leftAt.current = catchingUp === null ? attached.position : null;
            stream.current = null;
            // A core paint this stream was bringing will not close now: it is drawn as it stands (#2794).
            pacer.streamClosed();
            if (close.by === "connection") connectionEnded();
            if (!unmounted.current) streamEnded(attached, close);
            // A viewer detached while its pane is still mounted is being renewed for held input.
            // The next attach checks the program identity before releasing the queue (#4113).
            if (close.by === "viewer" && isCurrent() && !connection.closed) {
              setLostStreams((count) => count + 1);
              return;
            }
          }
          const end = terminalEnd(close);
          if (end === "lost") programLost();
          onEndNow.current?.(address, end, close.by === "core" ? endFacts(close) : undefined);
          if (end === "lost") settle(null, isCurrent);
        });
        drainTo(attached);
        focusWhenFree(ready);
        return attached;
      },
      (cause: unknown) => {
        // The connection dropped mid-attach: the next one attaches again (below).
        if (connection.closed || !isCurrent()) return;
        setOpening(false);
        settle({ cause }, isCurrent);
      },
    );
    answering.current = { connection, address, answered };
    // One core can be reached over two open lines (a machine in two meshes): the viewer on the line left behind goes, or
    // it would keep drawing here and keep its size at the core.
    stream.current?.retireForReconnect();
  });

  useEffect(() => {
    if (wt === null || !shown) return;
    // A renderer not attached yet (the first, or one mounted again by Try again) attaches here too, once shown.
    const attached = attachedView.current === wt && attachedTo.current === connection;
    if (attached && reattachedFor.current === lostStreams) return;
    reattachedFor.current = lostStreams;
    attach.current(wt);
  }, [wt, connection, shown, lostStreams, attach]);

  // A renderer replaced since (Try again) holds no screen until its own attach is answered.
  return {
    opening,
    painted: painted === wt ? wt : null,
    restarting,
    ended,
    unopened,
    clearUnopened: () => setUnopened(null),
    onEndNow,
  };
}
