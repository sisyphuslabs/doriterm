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

/** Watches for a selector each frame, up to `limitMs`, and reports the paint that first shows it. */
function whenShown(selector: string, since: number, limitMs: number, done: (at: number) => void): void {
  const look = (): void => {
    if (document.querySelector(selector) !== null) afterPaint(done);
    else if (performance.now() - since < limitMs) requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
}

const FIRST_SCREEN = "[data-agent-group-card], [data-terminal] .term-row";
const drawnTerminals = (): Element[] =>
  [...document.querySelectorAll("[data-terminal]")].filter((terminal) => terminal.querySelector(".term-row") !== null);

/**
 * Times what a person waits for on this device (interaction-timings.ts): the first screen after a load (the agents list
 * or a drawn terminal), each tap until the next paint, and a tap that opens a terminal until its rows are drawn. Reads
 * the page only, so the screens it times carry no hooks of their own.
 */
export function watchInteractions(build: string): void {
  const record = (kind: TimingKind, ms: number): void => recordTiming(build, kind, ms);
  whenShown(FIRST_SCREEN, 0, 30_000, (at) => record("firstScreen", at));
  window.addEventListener(
    "pointerup",
    (event) => {
      const tapped = event.timeStamp;
      afterPaint((at) => record("tap", at - tapped));
      const drawnBefore = new Set(drawnTerminals());
      const opened = (): boolean => drawnTerminals().some((terminal) => !drawnBefore.has(terminal));
      const look = (): void => {
        if (opened()) afterPaint((at) => record("terminalOpen", at - tapped));
        else if (performance.now() - tapped < 3000) requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    },
    { capture: true, passive: true },
  );
}
