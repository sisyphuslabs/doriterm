import { cn, DURATION, motionTiming, Spinner, useShownAfter, type MotionTiming } from "@doriface/ui";
import { useLayoutEffect, useRef, useState } from "react";
import { TerminalOpeningMatrix, useOpeningReducedMotion } from "./terminal-opening-matrix.tsx";

/** Compositor-only fade-in timing for the terminal opening stage: smooth decelerate without a frame-1 pop. */
export function openingEnterTiming(reduced: boolean): MotionTiming {
  return reduced ? { duration: DURATION.micro, easing: "linear" } : motionTiming("card", "enter");
}

/** Compositor-only fade-out timing for the terminal opening overlay: shorter than enter, dissolves cleanly. */
export function openingExitTiming(reduced: boolean): MotionTiming {
  return reduced ? { duration: DURATION.micro, easing: "linear" } : motionTiming("standard", "standard");
}

/**
 * A wait that says what it waits for, quietly: nothing while the wait is under a second, then its line and a spinner,
 * kept at least half a second so they never blink (#2768). It is a status from the start, so assistive tech hears the
 * label at once, and the parent places the whole state where the content would otherwise be. A parent whose content is
 * already there under it (a pane's terminal) keeps it mounted and passes `busy`, so the half-second hold can run past
 * the end of the wait; one that swaps it for the content mounts it only while waiting.
 *
 * On `surface="terminal"`, once the wait crosses the show delay the overlay fades in a theme-native cipher cascade
 * behind the high-contrast `Opening…` capsule (skipped under `prefers-reduced-motion` / `Animation: Off`). When the
 * wait ends, the `role="status"` landmark clears immediately while the visual layer dissolves smoothly on the
 * compositor so the live terminal never cuts in abruptly.
 */
export function QuietBusy({
  label,
  text,
  className,
  busy = true,
  surface = "chrome",
}: {
  label: string;
  text: string;
  className?: string;
  busy?: boolean;
  /** Terminal canvases can be dark while the app chrome is light, so terminal overlays pair `--term-fg` with `--term-bg`. */
  surface?: "chrome" | "terminal";
}) {
  const shown = useShownAfter(busy);
  const terminal = surface === "terminal";
  const reduced = useOpeningReducedMotion();

  // Keep the terminal overlay mounted through its compositor fade-out when `shown` drops to false after appearing,
  // avoiding a 1-frame unmount that would clear the canvas pixels.
  const [prevShown, setPrevShown] = useState(shown);
  const [exiting, setExiting] = useState(false);
  if (shown !== prevShown) {
    setPrevShown(shown);
    if (terminal && prevShown && !shown && !busy) setExiting(true);
    else if (shown && exiting) setExiting(false);
  }
  if (busy && exiting) setExiting(false);

  const rootRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const reducedNow = useRef(reduced);
  reducedNow.current = reduced;

  useLayoutEffect(() => {
    if (!terminal || !shown) return undefined;
    const stage = stageRef.current;
    if (stage === null || typeof stage.animate !== "function") return undefined;
    const anim = stage.animate([{ opacity: 0 }, { opacity: 1 }], openingEnterTiming(reducedNow.current));
    return () => anim.cancel();
  }, [terminal, shown]);

  useLayoutEffect(() => {
    if (!terminal || !exiting) return undefined;
    const root = rootRef.current;
    const timing = openingExitTiming(reducedNow.current);
    let done = false;
    const finish = (): void => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      setExiting(false);
    };
    const anim =
      root !== null && typeof root.animate === "function"
        ? root.animate([{ opacity: 1 }, { opacity: 0 }], { ...timing, fill: "forwards" })
        : null;
    // Safety fallback matches leave-motion.ts: a background tab or minimal test DOM still unmounts cleanly.
    const timer = setTimeout(finish, anim === null ? timing.duration : timing.duration + 100);
    anim?.finished.then(finish, finish);
    return () => {
      done = true;
      clearTimeout(timer);
      anim?.cancel();
    };
  }, [terminal, exiting]);

  if (!busy && !shown && !exiting) return null;

  if (!terminal) {
    return (
      <div
        role="status"
        aria-label={label}
        className={cn(
          "pointer-events-none flex items-center justify-center gap-2 text-xs text-muted-foreground",
          className,
        )}
      >
        {shown ? (
          <>
            <Spinner />
            <span>{text}</span>
          </>
        ) : null}
      </div>
    );
  }

  return (
    <div
      ref={rootRef}
      role={exiting ? undefined : "status"}
      aria-label={exiting ? undefined : label}
      aria-hidden={exiting ? true : undefined}
      data-leaving={exiting ? "" : undefined}
      data-slot={exiting ? "terminal-opening-exit" : undefined}
      data-opening-state={exiting ? "exiting" : shown ? "shown" : "waiting"}
      className={cn("pointer-events-none flex items-center justify-center overflow-hidden text-term-fg", className)}
    >
      {shown || exiting ? (
        <div
          ref={stageRef}
          data-slot="terminal-opening-stage"
          className="relative flex size-full items-center justify-center"
        >
          {reduced ? null : <TerminalOpeningMatrix active={shown && !exiting} />}
          <span
            data-slot={exiting ? undefined : "terminal-opening-pill"}
            className={cn(
              "relative z-10 inline-flex items-center gap-2.5 rounded-full px-4 py-2 text-sm font-medium tracking-[-0.01em]",
              "border border-[color-mix(in_oklab,var(--term-fg)_16%,transparent)]",
              "bg-[color-mix(in_oklab,var(--term-fg)_8%,var(--term-bg))]",
              "text-[color-mix(in_oklab,var(--term-fg)_92%,var(--term-bg))]",
              "shadow-[0_6px_24px_-6px_color-mix(in_oklab,var(--term-bg)_85%,transparent)]",
            )}
          >
            <Spinner className="text-term-fg" />
            <span>{text}</span>
          </span>
        </div>
      ) : null}
    </div>
  );
}
