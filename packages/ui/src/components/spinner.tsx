import { useLayoutEffect, useRef } from "react";
import { cn } from "../lib/cn.ts";
import { useDelayedTrue } from "../lib/spinner-delay.ts";

export interface SpinnerProps {
  readonly className?: string;
  /** Accessible label; omit when a visible label sits next to it. */
  readonly label?: string;
}

/**
 * Starts every spinner's turn (or reduced-motion pulse) at the document timeline's zero, so all the spinners on a page
 * stand at the same angle at the same moment however late each one mounted (#1565). An animation already there is left
 * alone, so a second call writes nothing (#1555). A paused turn is left as it stands: setting its start time would set it
 * going again (the landing's motion toggle pauses the mockups' spinners, #1179).
 *
 * Reading animations makes the browser work out the page's style, and a written start time makes it stale again, so
 * every element's animations are read before any is written: one style pass however many spinners there are (#3180).
 * Returns the elements it put in step: those with no paused animation.
 */
export function inStep<E extends Pick<Element, "getAnimations">>(...elements: readonly (E | null)[]): E[] {
  const read = elements.flatMap((element) =>
    element === null || typeof element.getAnimations !== "function"
      ? []
      : [{ element, animations: element.getAnimations() }],
  );
  const running: E[] = [];
  for (const { element, animations } of read) {
    if (animations.some((animation) => animation.playState === "paused")) continue;
    for (const animation of animations) if (animation.startTime !== 0) animation.startTime = 0;
    running.push(element);
  }
  return running;
}

/** A whole number of the turn's 900 ms and of the reduced-motion pulse's 1.8 s (tokens.css, base.css). */
const CYCLE_MS = 1800;

/**
 * Starts a just-mounted spinner where the shared clock stands, without reading the page: a negative delay of the clock's
 * place in the cycle puts its first frame within a frame or two of the others. Reading its animation here made the
 * browser work out the page's style in the middle of the commit that mounted it (#3459 U3); the exact start time is set
 * once the animation has started (inStepOnStart).
 */
function leadOnMount(element: HTMLElement | null): void {
  if (element === null) return;
  element.style.animationDelay = `${-(Number(document.timeline?.currentTime ?? 0) % CYCLE_MS)}ms`;
}

const starting = new Set<HTMLElement>();

/** Puts every spinner whose animation has started in step, together: one read of them all, then the writes (#3180). */
function inStepStarted(): void {
  const started = [...starting].filter((each) => each.isConnected);
  starting.clear();
  // The mount's lead goes, since the start time now carries it.
  for (const each of inStep(...started)) each.style.removeProperty("animation-delay");
}

/**
 * Puts a spinner whose animation started in step just after the next frame is painted: the page's style is worked out
 * there, so reading the animations costs no style pass. In the frame the animation starts, the mount that started it has
 * left the style stale, and a read there (or in that frame's requestAnimationFrame) works it out again (#3459 U3).
 */
function inStepOnStart(element: HTMLElement): void {
  if (starting.size === 0) requestAnimationFrame(() => setTimeout(inStepStarted, 0));
  starting.add(element);
}

/**
 * herdr-app's working glyph: one turn per 900 ms, or a gentle opacity pulse under reduced motion, in step with the
 * others. The box that turns is an HTML one around the glyph: on a display whose scale is not 1 (every Retina display)
 * Chromium does not hand a transform animated on an svg element to its compositor, so a spinner that turned its own
 * svg had the page recalculate style and rebuild its layer tree on every frame, for every spinner on screen, for as
 * long as an agent worked (#2607). An HTML box's turn runs on the compositor at the display's frame rate, and the page
 * does no work for it.
 */
export function Spinner({ className, label }: SpinnerProps) {
  const turn = useRef<HTMLSpanElement>(null);
  // Mounting starts the turn near the shared clock. Every animation that starts (this one, or a later one when reduced
  // motion is switched or the box is shown again) is put exactly in step by animationstart, so a render reads nothing.
  useLayoutEffect(() => leadOnMount(turn.current), []);
  return (
    <span
      ref={turn}
      // CSS can replace the animation with no render, as when reduced motion is switched on while it turns (#1555).
      onAnimationStart={(event) => inStepOnStart(event.currentTarget)}
      data-slot="spinner-turn"
      className={cn("block size-3 shrink-0 animate-spin-status", className)}
    >
      <svg
        // Containers that size their icons leave the spinner's glyph alone by this mark (spinner-size.test.ts).
        data-slot="spinner"
        viewBox="0 0 16 16"
        fill="none"
        role={label === undefined ? undefined : "img"}
        aria-label={label}
        aria-hidden={label === undefined ? true : undefined}
        className="block size-full"
      >
        <circle cx="8" cy="8" r="6" stroke="currentColor" strokeOpacity="0.25" strokeWidth="2" />
        <path d="M8 2a6 6 0 0 1 6 6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      </svg>
    </span>
  );
}

/**
 * A spinner for a wait that may still be quick: it stays hidden until {@link SPINNER_DELAY_MS} passes, and its box is
 * kept while it waits, so its arrival moves nothing around it.
 */
export function DelayedSpinner({ className }: { readonly className?: string }) {
  const shown = useDelayedTrue(true);
  return (
    <span aria-hidden="true" className={cn("inline-flex size-3 shrink-0 items-center justify-center", className)}>
      {shown ? <Spinner /> : null}
    </span>
  );
}
