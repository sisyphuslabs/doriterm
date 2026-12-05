import { recordTiming, type TimingKind } from "./interaction-timings.ts";

/** A paint after now: the frame's callback, then a task after it, which runs once that frame is on screen. */
function afterPaintDefault(done: (at: number) => void): void {
  requestAnimationFrame(() => {
    const channel = new MessageChannel();
    channel.port1.addEventListener("message", () => done(performance.now()), { once: true });
    channel.port1.start();
    channel.port2.postMessage(null);
  });
}

/** An event's time on the performance clock: an engine that stamps events with epoch time is moved onto it. */
const eventTime = (stamp: number, now: () => number, timeOrigin: number): number =>
  stamp > now() + 60_000 ? stamp - timeOrigin : stamp;

/** Not on screen for a person: in a hidden tab, under a covering layer, or in the background of a push. */
const shown = (element: Element): boolean => element.closest("[hidden], [inert], [aria-hidden='true']") === null;

/** The drawn terminal a person sees now, if any. */
function shownTerminal(doc: Pick<Document, "querySelectorAll">): Element | null {
  for (const terminal of doc.querySelectorAll("[data-terminal]"))
    if (shown(terminal) && terminal.querySelector(".term-row") !== null) return terminal;
  return null;
}

function anyAgentCardShown(doc: Pick<Document, "querySelectorAll">): boolean {
  for (const card of doc.querySelectorAll("[data-agent-group-card]")) if (shown(card)) return true;
  return false;
}

const WATCH_MS = 3000;
const FIRST_SCREEN_MS = 30_000;
/** Marks the /perf page, whose clicks are not timed (its Reset would be undone by its own sample). */
const UNTIMED = "data-untimed";
const OBSERVE_OPTIONS: MutationObserverInit = {
  childList: true,
  subtree: true,
  attributes: true,
  attributeFilter: ["hidden", "inert", "aria-hidden", "data-terminal", "data-agent-group-card", "class"],
};

export interface WatchDependencies {
  readonly document?: Document;
  readonly window?: Window;
  readonly now?: () => number;
  readonly timeOrigin?: number;
  readonly requestFrame?: (callback: () => void) => number;
  readonly cancelFrame?: (id: number) => void;
  readonly setTimer?: (callback: () => void, ms: number) => ReturnType<typeof setTimeout>;
  readonly clearTimer?: (id: ReturnType<typeof setTimeout>) => void;
  readonly afterPaint?: (done: (at: number) => void) => void;
  readonly createObserver?: (callback: MutationCallback) => Pick<MutationObserver, "observe" | "disconnect">;
  readonly record?: (build: string, kind: TimingKind, ms: number) => void;
}

/**
 * Times what a person waits for on this device (interaction-timings.ts): the first screen after a load (the agents list
 * or a terminal, drawn and shown), each tap until the next paint, and a tap that brings a different terminal on screen
 * until its rows are drawn. Observes mutations on document.body while active (batched to a single rAF per frame) with
 * timeout cleanup, instead of polling every frame for 3 s after every click.
 */
export function watchInteractions(build: string, deps: WatchDependencies = {}): () => void {
  const doc = deps.document ?? document;
  const win = deps.window ?? window;
  const now = deps.now ?? (() => performance.now());
  const timeOrigin = deps.timeOrigin ?? performance.timeOrigin;
  const requestFrame = deps.requestFrame ?? ((callback) => requestAnimationFrame(callback));
  const cancelFrame = deps.cancelFrame ?? ((id) => cancelAnimationFrame(id));
  const setTimer = deps.setTimer ?? ((callback, ms) => setTimeout(callback, ms));
  const clearTimer = deps.clearTimer ?? ((id) => clearTimeout(id));
  const afterPaint = deps.afterPaint ?? afterPaintDefault;
  const createObserver = deps.createObserver ?? ((callback) => new MutationObserver(callback));
  const recordSample = deps.record ?? recordTiming;

  let disposed = false;
  let firstScreen = true;
  let tap: { readonly at: number; readonly before: Element | null } | null = null;
  let frameId: number | null = null;
  let firstScreenTimer: ReturnType<typeof setTimeout> | null = null;
  let tapTimer: ReturnType<typeof setTimeout> | null = null;
  let observing = false;

  const record = (kind: TimingKind, ms: number): void => {
    if (!disposed) recordSample(build, kind, ms);
  };
  const clearFirstScreenTimer = (): void => {
    if (firstScreenTimer === null) return;
    clearTimer(firstScreenTimer);
    firstScreenTimer = null;
  };
  const clearTapTimer = (): void => {
    if (tapTimer === null) return;
    clearTimer(tapTimer);
    tapTimer = null;
  };
  const cancelPendingFrame = (): void => {
    if (frameId === null) return;
    cancelFrame(frameId);
    frameId = null;
  };

  const syncObserver = (): void => {
    const need = !disposed && (firstScreen || tap !== null);
    if (need && !observing) {
      const root = doc.body ?? doc.documentElement;
      if (root !== null) {
        observer.observe(root, OBSERVE_OPTIONS);
        observing = true;
      }
    } else if (!need && observing) {
      observer.disconnect();
      observing = false;
      cancelPendingFrame();
    }
  };

  const look = (): void => {
    if (disposed) return;
    const terminal = firstScreen || tap !== null ? shownTerminal(doc) : null;
    if (firstScreen) {
      if (terminal !== null || anyAgentCardShown(doc)) {
        firstScreen = false;
        clearFirstScreenTimer();
        afterPaint((at) => record("firstScreen", at));
      } else if (now() > FIRST_SCREEN_MS) {
        firstScreen = false;
        clearFirstScreenTimer();
      }
    }
    if (tap !== null) {
      const { at, before } = tap;
      if (terminal !== null && terminal !== before) {
        tap = null;
        clearTapTimer();
        afterPaint((painted) => record("terminalOpen", painted - at));
      } else if (now() - at > WATCH_MS) {
        tap = null;
        clearTapTimer();
      }
    }
    syncObserver();
  };

  const scheduleLook = (): void => {
    if (disposed || (!firstScreen && tap === null) || frameId !== null) return;
    frameId = requestFrame(() => {
      frameId = null;
      look();
    });
  };

  const observer = createObserver(() => scheduleLook());
  syncObserver();
  firstScreenTimer = setTimer(
    () => {
      firstScreenTimer = null;
      firstScreen = false;
      syncObserver();
    },
    Math.max(0, FIRST_SCREEN_MS - now()),
  );
  scheduleLook();

  // Time spent in the background is not waiting for the app: what was pending is dropped, not timed.
  const onVisibility = (): void => {
    if (doc.visibilityState !== "hidden") return;
    firstScreen = false;
    tap = null;
    clearFirstScreenTimer();
    clearTapTimer();
    syncObserver();
  };
  const onClick = (event: Event): void => {
    if (event.target instanceof Element && event.target.closest(`[${UNTIMED}]`) !== null) return;
    const at = eventTime(event.timeStamp, now, timeOrigin);
    afterPaint((painted) => record("tap", painted - at));
    tap = { at, before: shownTerminal(doc) };
    clearTapTimer();
    tapTimer = setTimer(() => {
      tapTimer = null;
      tap = null;
      syncObserver();
    }, WATCH_MS);
    syncObserver();
  };
  doc.addEventListener("visibilitychange", onVisibility);
  win.addEventListener("click", onClick, { capture: true, passive: true });

  return () => {
    disposed = true;
    firstScreen = false;
    tap = null;
    clearFirstScreenTimer();
    clearTapTimer();
    cancelPendingFrame();
    if (observing) {
      observer.disconnect();
      observing = false;
    }
    doc.removeEventListener("visibilitychange", onVisibility);
    win.removeEventListener("click", onClick, { capture: true });
  };
}
