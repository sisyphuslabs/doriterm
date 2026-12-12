// The page's motion on a timeline the evidence capture steps by hand (capture.e2e.ts). Each function runs in the page
// (page.evaluate serializes it alone), so each one carries everything it uses. Every animation and transition is held
// paused from the moment it starts and moved to the capture's time, so frame N of a build shows the motion exactly N
// frames in, on any machine and in any engine, however slowly the page draws. A command given mid-motion (a step) runs on
// the motion as it stands at that frame, so a motion cancelled and restarted from elsewhere shows as the jump it is.

/** Where the watched element is drawn on one frame, transforms included; null while it is not on the page. */
export interface Drawn {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly opacity: number;
}

/** The capture's time (ms), and when each held animation started on it and whether it has been played to its end. */
interface Timeline {
  now: number;
  readonly held: Map<Animation, { readonly start: number; done: boolean }>;
}

/**
 * Holds every animation already running, at the time it has reached, as time 0 of the capture, and from now on holds
 * each one as it starts (a script's Element.animate as it returns, a CSS transition or animation on the event it starts
 * with), started at the capture's current time: a slow engine cannot let one run ahead before it is held.
 */
export function holdTimeline(): void {
  const timeline: Timeline = { now: 0, held: new Map() };
  const hold = (motion: Animation, start: number): void => {
    if (timeline.held.has(motion)) return;
    motion.pause();
    timeline.held.set(motion, { start, done: false });
  };
  for (const motion of document.getAnimations()) hold(motion, -Number(motion.currentTime ?? 0));
  const animate = Element.prototype.animate;
  Element.prototype.animate = function held(this: Element, ...args: Parameters<Element["animate"]>): Animation {
    const motion = animate.apply(this, args);
    hold(motion, timeline.now);
    return motion;
  };
  for (const started of ["transitionrun", "animationstart"]) {
    document.addEventListener(
      started,
      (event) => {
        if (!(event.target instanceof Element)) return;
        for (const motion of event.target.getAnimations()) hold(motion, timeline.now);
      },
      true,
    );
  }
  Object.assign(window, { evidenceTimeline: timeline });
}

/** Sets the capture's time before a step at `at` ms, so whatever the step starts is held as started then. */
export function stepAt(at: number): void {
  (window as unknown as { evidenceTimeline: Timeline }).evidenceTimeline.now = at;
}

/**
 * Moves every held animation to `t` ms on the capture's timeline (one not yet held is held from `t`), plays any that
 * reached its end to the end so its `finished` settles the page as it would, waits for the frame to be drawn, and says
 * where `watch` is drawn.
 */
export async function seekTo({ t, watch }: { readonly t: number; readonly watch: string }): Promise<Drawn | null> {
  const timeline = (window as unknown as { evidenceTimeline: Timeline }).evidenceTimeline;
  timeline.now = t;
  for (const motion of document.getAnimations()) {
    if (timeline.held.has(motion)) continue;
    motion.pause();
    timeline.held.set(motion, { start: t, done: false });
  }
  for (const [motion, at] of timeline.held) {
    if (at.done || motion.playState === "idle") continue;
    const end = Number(motion.effect?.getComputedTiming().endTime ?? Infinity);
    if (Number.isFinite(end) && t - at.start >= end) {
      at.done = true;
      motion.finish();
    } else motion.currentTime = Math.max(0, t - at.start);
  }
  await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  const element = document.querySelector(watch);
  if (element === null) return null;
  const { x, y, width, height } = element.getBoundingClientRect();
  return { x, y, width, height, opacity: Number(getComputedStyle(element).opacity) };
}
