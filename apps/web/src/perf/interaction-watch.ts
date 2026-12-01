import { recordTiming, type TimingKind } from "./interaction-timings.ts";

/** A paint after now: the frame's callback, then a task after it, which runs once that frame is on screen. */
function afterPaint(done: (at: number) => void): void {
  requestAnimationFrame(() => {
    const channel = new MessageChannel();
    channel.port1.addEventListener("message", () => done(performance.now()), { once: true });
    channel.port1.start();
    channel.port2.postMessage(null);
  });
}

/** An event's time on the performance clock: an engine that stamps events with epoch time is moved onto it. */
const eventTime = (stamp: number): number =>
  stamp > performance.now() + 60_000 ? stamp - performance.timeOrigin : stamp;

/** Not on screen for a person: in a hidden tab, under a covering layer, or in the background of a push. */
const shown = (element: Element): boolean => element.closest("[hidden], [inert], [aria-hidden='true']") === null;

/** The drawn terminal a person sees now, if any. */
function shownTerminal(): Element | null {
  for (const terminal of document.querySelectorAll("[data-terminal]"))
    if (terminal.querySelector(".term-row") !== null && shown(terminal)) return terminal;
  return null;
}

const firstScreenShown = (): boolean =>
  shownTerminal() !== null || [...document.querySelectorAll("[data-agent-group-card]")].some(shown);

const WATCH_MS = 3000;
/** Marks the /perf page, whose clicks are not timed (its Reset would be undone by its own sample). */
const UNTIMED = "data-untimed";

/**
 * Times what a person waits for on this device (interaction-timings.ts): the first screen after a load (the agents list
 * or a terminal, drawn and shown), each tap until the next paint, and a tap that brings a different terminal on screen
 * until its rows are drawn. One frame watcher serves all of it; a new tap replaces the one before. Reads the page only,
 * so the screens it times carry no hooks of their own.
 */
export function watchInteractions(build: string): void {
  const record = (kind: TimingKind, ms: number): void => recordTiming(build, kind, ms);
  let firstScreen = true;
  let tap: { readonly at: number; readonly before: Element | null } | null = null;
  let watching = false;
  const look = (): void => {
    if (firstScreen && firstScreenShown()) {
      firstScreen = false;
      afterPaint((at) => record("firstScreen", at));
    }
    if (tap !== null) {
      const { at, before } = tap;
      const terminal = shownTerminal();
      if (terminal !== null && terminal !== before) {
        tap = null;
        afterPaint((painted) => record("terminalOpen", painted - at));
      } else if (performance.now() - at > WATCH_MS) tap = null;
    }
    if (firstScreen && performance.now() > 30_000) firstScreen = false;
    watching = firstScreen || tap !== null;
    if (watching) requestAnimationFrame(look);
  };
  const watch = (): void => {
    if (watching) return;
    watching = true;
    requestAnimationFrame(look);
  };
  watch();
  // Time spent in the background is not waiting for the app: what was pending is dropped, not timed.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "hidden") return;
    firstScreen = false;
    tap = null;
  });
  window.addEventListener(
    "click",
    (event) => {
      if (event.target instanceof Element && event.target.closest(`[${UNTIMED}]`) !== null) return;
      const at = eventTime(event.timeStamp);
      afterPaint((painted) => record("tap", painted - at));
      tap = { at, before: shownTerminal() };
      watch();
    },
    { capture: true, passive: true },
  );
}
