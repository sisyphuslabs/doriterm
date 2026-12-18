import type { TerminalStream } from "@doriface/client";
import { machineOf } from "@doriface/protocol";
import { cn, useCommittedRef } from "@doriface/ui";
import { Terminal, type TerminalHandle, type WTerm } from "@wterm/react";
import { TERMINAL_RENDERER } from "./renderer-choice.ts";
import {
  type RefObject,
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useHeldGrid } from "./use-held-grid.ts";
import { localTerminal, useGridHold } from "./grid-hold.ts";
import { answersFromAnotherMachine } from "../approval/answerer.ts";
import { ResizeVeil } from "./resize-veil.tsx";
import { DIVIDER_DRAG } from "../layout/pane-resizing.ts";
import { WINDOW_RESIZE } from "../layout/window-resize.ts";
import { LAYOUT_MOVE } from "../workspace/layout-motion.ts";
import { handBack } from "./hand-back.ts";
import { useScreenAwake } from "../device/keep-awake.ts";
import { rendererOptions } from "../ghostty/render-options.ts";
import { isBrowsing, useBrowseMode } from "./browse-mode.ts";
import { PasteDialog } from "./paste-dialog.tsx";
import { KittyPngTranscoder, terminalPngDecoder } from "./kitty-png.ts";
import { OutputPacer } from "./output-pacer.ts";
import { useDarkScheme } from "./use-dark-scheme.ts";
import { useTerminalPalette } from "./use-terminal-palette.ts";
import { useBehaviors, type PendingPaste } from "./use-behaviors.ts";
import { useFocusAfterSelect } from "./use-focus-after-select.ts";
import { useProgramWheel } from "./program-wheel.ts";
import { useTouchWheel } from "./touch-wheel.ts";
import { HeldNotice } from "./held-notice.tsx";
import { useHold } from "./typing-state.ts";
import { useWheelScroll } from "./use-wheel-scroll.ts";
import { useSelectionCells } from "./use-selection-cells.ts";
import { useDragSelect } from "./use-drag-select.ts";
import { Ended } from "./ended.tsx";
import {
  askingForKeyboard,
  isRegainingReport,
  quietKeyboard,
  regainingFocus,
  useTerminalPort,
} from "./terminal-port.ts";
import type { TerminalEnd, TerminalEndFacts } from "./terminal-end.ts";
import type { TerminalViewProps } from "./terminal-view-props.ts";
import { Unopened } from "./unopened.tsx";
import { JumpToBottom, TerminalScrollbar, useTerminalScroll } from "./terminal-scroll.tsx";
import { QuietBusy } from "./quiet-busy.tsx";
import { TerminalFind } from "./terminal-find.tsx";
import { TerminalLinks } from "./terminal-links.tsx";
import { useTerminalActions } from "./use-terminal-actions.ts";
import { useTerminalFont } from "./use-terminal-font.ts";
import { usePreedit } from "./use-preedit.ts";
import { usePredictionOverlay } from "./use-prediction-overlay.ts";
import { predictionSeam } from "./prediction-seam.ts";
import { usePredictionMode } from "./prediction-mode.ts";
import { nativeSurfacesStore, useNativeSurfaces } from "../dsp/native-surfaces.ts";
import { createDspBridge } from "../dsp/bridge.ts";
import { PredictorView } from "./prediction-view.ts";
import type { TerminalInput } from "./terminal-view-props.ts";
import { wideGlyphScaler } from "./face-scales.ts";
import { GlyphWarmup } from "./glyph-warmup.ts";
import { TerminalMenus } from "./terminal-menus.tsx";
import { useTerminalCore } from "./use-terminal-core.ts";
import { useTerminalInput } from "./use-terminal-input.ts";
import { usePaneVisibility } from "./use-pane-visibility.ts";
import { useSharedScreen } from "./use-shared-screen.ts";
import { type Attachment, type PaintHold, useTerminalAttach } from "./use-terminal-attach.ts";
import { useKeyboardClaim } from "./use-keyboard-claim.ts";
import { useInUseReclaim, useSizeReclaim } from "./use-size-reclaim.ts";
import { usePtySize } from "./use-pty-size.ts";
import { usePtyFitScale } from "./pty-fit-scale.ts";
import { useCursor } from "./use-cursor.ts";
import { useTerminalSizing } from "./use-terminal-sizing.ts";

/** What moves a terminal's box while its grid and host size wait (grid-hold.ts). */
const MOVES = [DIVIDER_DRAG, WINDOW_RESIZE, LAYOUT_MOVE] as const;

const NativeSurfaceLayer = lazy(() =>
  import("../dsp/native-layer.tsx").then((module) => ({ default: module.NativeSurfaceLayer })),
);

/** One libghostty terminal attached to one hc channel; output credit returns once it is written. */
export function TerminalView(props: TerminalViewProps) {
  const { connection, address, pid, live, focused, label, className, transformInput, onPort, onEnd } = props;
  const { onEnded, jumpClearance, claimed = true, softKeyboard = false, typesComposition = false } = props;
  const { browsing = false, below } = props;
  const inputHeld = useHold(address) !== null;
  const [wt, setWt] = useState<WTerm | null>(null);
  const pane = useRef<HTMLDivElement | null>(null);
  const answer = useHeldGrid(wt, pane, below);
  const stream = useRef<TerminalStream | null>(null);
  const { config, hostSize, inputStarts: sizeFromHere } = useTerminalSizing(wt, address, stream);
  // The person typed into this view: its program was up and taking input, so it had started (#3844).
  const started = useRef(false);
  const inputStarts = useCallback((): void => {
    started.current = true;
    sizeFromHere();
  }, [sizeFromHere]);
  const endWith = useCallback(
    (ended: string, end: TerminalEnd, facts?: TerminalEndFacts): void => onEnd?.(ended, end, started.current, facts),
    [onEnd],
  );
  const veil = useGridHold(
    wt,
    pane,
    hostSize,
    stream,
    MOVES,
    !localTerminal(answersFromAnotherMachine(connection), address),
  );
  const options = useMemo(() => rendererOptions(config), [config]);
  const bridge = useMemo(() => createDspBridge(), []);
  const nativeSurfaces = useNativeSurfaces();
  const surfaceDrawn = useSyncExternalStore(bridge.subscribe, bridge.surfaceDrawn);
  const dark = useDarkScheme();
  useScreenAwake();
  const [paste, setPaste] = useState<PendingPaste | null>(null);
  /** The find bar's open count while it is open (each ask selects its query again), null while closed. */
  const [finding, setFinding] = useState<number | null>(null);
  const openFind = useCallback(() => setFinding((count) => (count ?? 0) + 1), []);
  const handle = useRef<TerminalHandle | null>(null);
  /**
   * Counts the changes to the core's cells: each write that reaches it (output held behind a Kitty PNG decode counts when
   * it is written, not when it arrived) and each resize, which reflows the scrollback. A find reads the cells again only
   * when it moves (#1207).
   */
  const written = useRef(0);
  const scroll = useTerminalScroll(wt);
  const outputShown = useCommittedRef(scroll.changed);
  const { core, error } = useTerminalCore();
  const coreNow = useCommittedRef(core);
  // The program's output reaches the core through this: Kitty images sent as PNG are decoded to RGBA on the way.
  const output = useMemo(() => {
    const write = (part: Uint8Array): void => {
      handle.current?.write(part);
      written.current += 1;
      // Output held behind a decode is written after its frame: the overlays read the grid again for it.
      outputShown.current();
    };
    return new KittyPngTranscoder(
      (bytes) => {
        if (nativeSurfacesStore.value) bridge.settle(bytes, write);
        else write(bytes);
      },
      terminalPngDecoder,
      // Pixels go straight to the core only while the terminal writes into it: the bytes it hands back for them are
      // written to it at once.
      (header, pixels, format) => {
        const engine = coreNow.current;
        return engine !== null && handle.current?.instance?.bridge === engine
          ? engine.kittyRgbaCommand(header, pixels, format)
          : null;
      },
    );
  }, [outputShown, coreNow, bridge]);
  const warmup = useGlyphWarmup(wt);
  // Output is written once a frame and credited only then, so a flood cannot starve clicks and keys (#560).
  const pacer = useMemo(
    () =>
      new OutputPacer((bytes) => {
        output.push(bytes);
        warmup.current?.note(bytes);
      }),
    [output, warmup],
  );
  useEffect(() => () => pacer.drop(), [pacer]);
  // The program answers the size its pty takes, not each refit of the grid: a pinch refits it at every step and sends one
  // size at its end, and a view drawing at another viewer's size answers to that one. The pacer reads the output that
  // follows against that size (resize-answer.ts).
  useEffect(() => hostSize.onSent(({ cols }) => pacer.resized(cols)), [hostSize, pacer]);

  const { isFocused, focusWhenFree } = useKeyboardClaim(handle, focused, claimed, softKeyboard);

  useCursor(wt, handle, options.cursorSequence);
  useTerminalPalette(wt, config, dark, stream);

  const onUnsafePaste = useCallback((pending: PendingPaste) => setPaste(pending), []);
  const predict = useRef<((data: TerminalInput) => void) | null>(null);
  // Each stream, first or after a reconnect, starts the predictor over: what it predicted for the last one says nothing
  // about this one (Predictor.reset).
  const streamStarted = useRef<(() => void) | null>(null);
  const input = useTerminalInput({
    wt,
    handle,
    stream,
    connection,
    address,
    transformInput,
    typesComposition,
    predict,
    inputStarts,
  });
  const {
    pending,
    answered,
    typedInto,
    typed,
    pasted,
    pasteFiles,
    connectionEnded,
    programLost,
    drainTo,
    streamEnded,
    linkReady,
    lost,
  } = input;
  useRendererAnswers(wt, handle, answered);
  useTerminalPort(handle, typed, onPort, pasteFiles, softKeyboard);
  // A touch surface's field asks for no soft keyboard on its own: a press in the terminal leaves it down, and only the
  // keys that ask for one raise it (#1375).
  useEffect(() => {
    if (wt !== null && softKeyboard) quietKeyboard(wt.element);
  }, [wt, softKeyboard]);
  useSizeReclaim(softKeyboard || hostSize.touch, wt, stream, hostSize);
  usePtySize(connection, address, wt, stream, hostSize, pacer);
  usePtyFitScale(wt, hostSize);
  useInUseReclaim(wt, stream, hostSize, isFocused);
  useBehaviors(wt, stream, options, onUnsafePaste, pasteFiles);
  useTerminalFont(wt, config);
  const prediction = useTerminalPrediction(wt, linkReady, predict, streamStarted);
  // A reattach replay holds the paint until it has settled (D5), and a synchronized update until it has come in (#2040);
  // tracked in a ref and applied imperatively so 20-60 Hz BSU/ESU toggles never re-render TerminalView (#3611).
  const paintHolds = useRef<Record<PaintHold, boolean>>({ replay: false, update: false });
  const holdPaint = useCallback((hold: PaintHold, held: boolean): boolean => {
    paintHolds.current = { ...paintHolds.current, [hold]: held };
    return paintHolds.current.replay || paintHolds.current.update;
  }, []);
  const paintHeldNow = useCallback((): boolean => paintHolds.current.replay || paintHolds.current.update, []);
  const predictedCursor = usePredictionOverlay(wt, prediction, paintHeldNow);
  const preedit = usePreedit(wt, predictedCursor);
  const shown = usePaneVisibility(wt, pacer);
  // @wterm/react's <Terminal> runs setRenderingPaused(false) inside a dependency-less useLayoutEffect on every parent
  // render; restore any active hold or hidden-pane pause in the same commit before paint (#3611).
  useLayoutEffect(() => {
    if (wt !== null && (!shown || paintHeldNow())) wt.setRenderingPaused(true);
  });
  useTerminalActions(wt, input, focused, shown, openFind);
  useFocusAfterSelect(wt, options.trimCopy);
  useTouchWheel(wt);
  // While input is held the wheel is the reader's, whatever the program asks for: it would not get the report (#5286).
  const scrollsPage = browsing || inputHeld;
  useWheelScroll(wt, options.scrollMultiplier, scrollsPage);
  useProgramWheel(wt, options.scrollMultiplier, scrollsPage);
  useDragSelect(wt, () => hostSize.pressed(stream.current));
  useSelectionCells(wt);
  useBrowseMode(wt, browsing);
  const attachment = useTerminalAttach({
    connection,
    address,
    pid,
    live,
    shown,
    wt,
    setWt,
    stream,
    pending,
    connectionEnded,
    programLost,
    drainTo,
    streamEnded,
    lost,
    pacer,
    output,
    dsp: bridge,
    isFocused,
    focusWhenFree,
    onEnd: endWith,
    onEnded,
    onStream: streamStarted,
    holdPaint,
    hostSize,
  });
  // Shared once the core's screen is in the grid: a blank grid before the attach would read as no dialog on screen.
  useSharedScreen(address, attachment.painted, pacer, input);

  const status = terminalStatus(attachment, props, error, setWt);
  if (status !== null) return status;
  if (core === null) return <div className={cn("min-h-0 flex-1 bg-term-bg", className)} aria-busy="true" />;
  return (
    <>
      {/* The scrollbar and the jump button overlay the terminal: neither takes room from the grid. */}
      <div
        ref={pane}
        // The terminal's background: a grid a divider drag holds narrower than its pane (grid-hold.ts) shows no gap beside it.
        className={cn("relative flex min-h-0 min-w-0 flex-1 flex-col bg-term-bg", answer.held && "overflow-hidden")}
        // In the desktop's pane grid the terminal's right padding is this box's, and the scrollbar is drawn in it
        // (styles.css, #3682).
        data-terminal-pane
        aria-busy={attachment.opening}
        data-held-grid={answer.held ? "" : undefined}
      >
        <Terminal
          data-selectable
          ref={handle}
          core={core}
          autoResize
          renderer={TERMINAL_RENDERER}
          {...(options.cursorBlink === undefined ? {} : { cursorBlink: options.cursorBlink })}
          aria-label={label}
          data-slot="terminal-viewport"
          data-terminal={address}
          data-ready={wt !== null}
          data-input-held={inputHeld ? true : undefined}
          data-predictor-ready={prediction !== null}
          className={cn("min-h-0 flex-1 bg-term-bg", (options.hollowCursor || inputHeld) && "cursor-hollow", className)}
          onReady={(ready) => {
            // The renderer no longer focuses itself as it starts (patches/@wterm%2Fdom@0.6.1.patch); the view decides.
            focusWhenFree(ready);
            // It attaches once it is shown (useTerminalAttach): a pane that mounts out of view opens no stream yet.
            setWt(ready);
          }}
          onData={(data) => isRegainingReport(handle, data) || typedInto(data)}
          onResize={(cols, rows) => {
            // The core reflows its rows to the new width, with no output: the cells a find read have moved.
            written.current += 1;
            hostSize.resize(stream.current, cols, rows);
          }}
          onFocus={(event) => {
            // The field taken again for the soft keyboard never left the terminal, as far as the program knows (#1519).
            if (regainingFocus(event.target)) return;
            // wterm focuses the terminal as it starts, and the patch drops that start call; a focus event can still
            // arrive for a pane the view did not choose. Only the focused pane's keeps it; any other hands it back to
            // where it was, so a pane another device adds never takes the keyboard.
            if (wt === null && !isFocused.current) return handBack(event);
            hostSize.focus(stream.current, true);
          }}
          onBlur={(event) => {
            if (!regainingFocus(event.target)) hostSize.focus(stream.current, false);
          }}
        />
        {nativeSurfaces ? (
          <Suspense fallback={null}>
            <NativeSurfaceLayer
              bridge={bridge}
              stream={stream}
              wt={wt}
              scroll={scroll}
              preedit={preedit}
              focused={focused}
              onPointerEnd={() => handle.current?.focus()}
            />
          </Suspense>
        ) : null}
        <QuietBusy
          busy={attachment.opening}
          surface="terminal"
          label="Opening terminal"
          text="Opening…"
          className="absolute inset-0 z-10 bg-term-bg"
        />
        <ResizeVeil veil={veil} />
        {wt === null ? null : (
          <>
            {surfaceDrawn ? null : <TerminalScrollbar wt={wt} scroll={scroll} />}
            {surfaceDrawn ? null : <TerminalLinks wt={wt} address={address} connection={connection} />}
            {finding === null ? null : (
              <TerminalFind
                wt={wt}
                address={address}
                scroll={scroll}
                written={written}
                opened={finding}
                onClose={() => {
                  setFinding(null);
                  if (isBrowsing(wt.element)) return;
                  askingForKeyboard(handle, softKeyboard);
                  wt.focus();
                }}
              />
            )}
            <HeldNotice
              address={address}
              connection={connection}
              wt={wt}
              pacer={pacer}
              onTypeOn={input.typeOn}
              onInterrupt={input.interruptAndTypeOn}
            />
            {surfaceDrawn ? null : (
              <JumpToBottom
                wt={wt}
                scroll={scroll}
                {...(jumpClearance === undefined ? {} : { clearance: jumpClearance })}
              />
            )}
          </>
        )}
        <PasteDialog
          paste={paste}
          onCancel={() => setPaste(null)}
          onPaste={(text) => {
            pasted(text);
            // What waited on the paste goes after it, never ahead (#2773): the phone card's Return.
            paste?.after?.();
            setPaste(null);
            // The confirmed paste is the line now being typed: the terminal takes the keyboard back, as its keys do. A
            // draft the phone card sent (`after`) keeps the focus where its Send left it: the card's field (#2773).
            if (paste?.after === undefined) {
              askingForKeyboard(handle, softKeyboard);
              handle.current?.focus();
            }
          }}
        />
        <TerminalMenus
          machine={machineOf(address) ?? null}
          wt={wt}
          handle={handle}
          trimCopy={options.trimCopy}
          pasteFiles={pasteFiles}
          browsing={browsing}
        />
      </div>
      {answer.held ? (
        <div ref={answer.ref} className="flex max-h-[70%] min-h-0 flex-none flex-col">
          {below}
        </div>
      ) : null}
    </>
  );
}

function useRendererAnswers(
  wt: WTerm | null,
  handle: RefObject<TerminalHandle | null>,
  answered: (data: string) => void,
): void {
  // The renderer's own answers (query replies, focus reports) go to the program as they are, never as the person typing
  // (#2794). The port's pass at the field's focus is unseen here too, as on onData.
  useEffect(() => {
    if (wt === null) return undefined;
    wt.onAnswer = (data) => {
      if (!isRegainingReport(handle, data)) answered(data);
    };
    return () => {
      wt.onAnswer = null;
    };
  }, [wt, handle, answered]);
}

function useTerminalPrediction(
  wt: WTerm | null,
  linkReady: () => boolean,
  predict: RefObject<((data: TerminalInput) => void) | null>,
  streamStarted: RefObject<(() => void) | null>,
) {
  // The real predictor reads every input and write of this view (#1595); a spec's stand-in replaces it when installed.
  const seam = useMemo(() => predictionSeam(wt), [wt]);
  // One rule on every path: in adaptive the predictor's display gate reads its measured echo round trip (#2003).
  const predictMode = usePredictionMode();
  const predictModeNow = useCommittedRef(predictMode);
  const [predictor, setPredictor] = useState<PredictorView | null>(null);
  useEffect(() => {
    if (wt === null || seam !== null) return undefined;
    const made = new PredictorView(wt, { linkReady, mode: () => predictModeNow.current });
    predict.current = (data) => made.typed(data);
    streamStarted.current = () => made.reset();
    setPredictor(made);
    return () => {
      predict.current = null;
      streamStarted.current = null;
      made.dispose();
      setPredictor(null);
    };
  }, [wt, seam, linkReady, predictModeNow, predict, streamStarted]);
  useEffect(() => predictor?.refresh(), [predictor, predictMode]);
  return seam ?? predictor;
}

function useGlyphWarmup(wt: WTerm | null): RefObject<GlyphWarmup | null> {
  // Wide characters in the output are laid out in idle time, so scrolling back to them is not the first time (#286).
  const warmup = useRef<GlyphWarmup | null>(null);
  useEffect(() => {
    if (wt === null) return undefined;
    const made = new GlyphWarmup(wt.element, () => wideGlyphScaler(wt.element));
    warmup.current = made;
    return () => {
      made.stop();
      if (warmup.current === made) warmup.current = null;
    };
  }, [wt]);
  return warmup;
}

function terminalStatus(
  attachment: Attachment,
  { address, className, closeLabel = "Close tab" }: TerminalViewProps,
  error: string | null,
  setWt: (instance: WTerm | null) => void,
) {
  if (error !== null) return <p className="p-4 text-prose text-destructive">{error}</p>;
  if (attachment.restarting) {
    return (
      <p role="status" className={cn("min-h-0 flex-1 bg-term-bg p-4 text-prose text-term-fg", className)}>
        The program in this terminal is restarting…
      </p>
    );
  }
  if (attachment.ended) {
    return (
      <Ended
        closeLabel={closeLabel}
        className={className}
        onClose={() => attachment.onEndNow.current?.(address, "closed")}
      />
    );
  }
  if (attachment.unopened !== null) {
    // Try again mounts a new terminal: until it attaches it is starting, so in a pane that is not focused its start-time
    // focus goes back where it was, as on the first start (#163).
    const retry = (): void => {
      setWt(null);
      attachment.clearUnopened();
    };
    return <Unopened why={attachment.unopened} className={className} onRetry={retry} />;
  }
  return null;
}
