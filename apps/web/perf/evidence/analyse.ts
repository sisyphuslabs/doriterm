import type { Drawn } from "./timeline.ts";

/** One captured frame: its time on the capture's timeline (ms) and where the watched element was drawn. */
export interface Frame {
  readonly t: number;
  readonly drawn: Drawn | null;
}

/** A frame where the watched element moved further than the motion around it allows, or vanished mid-motion. */
export interface Jump {
  readonly frame: number;
  readonly t: number;
  readonly kind: "jump" | "vanished";
  readonly step: number;
}

export interface Motion {
  /** px the element's centre moved since the frame before (0 on the first frame and while it is not drawn). */
  readonly steps: readonly number[];
  /** The first moving frame's step over the second's (B16: above 1.3 the first frame pops); null if it never moved. */
  readonly launchRatio: number | null;
  readonly largestStep: number;
  readonly jumps: readonly Jump[];
}

/** Under this many px a frame's step is not seen as movement. */
const STILL = 0.5;
/** A step over this many px is a motion still settling, too small to see but not yet at rest. */
const SETTLING = 0.01;
/** A step this many times its neighbours' is a pop or a jump (B16's launch ratio, applied to every frame). */
const RATIO = 1.3;
/** Steps up to this many px never read as a jump, whatever their ratio (B16's small-move limit). */
const SMALL = 4;

const centre = (drawn: Drawn): { readonly x: number; readonly y: number } => ({
  x: drawn.x + drawn.width / 2,
  y: drawn.y + drawn.height / 2,
});

/**
 * The watched element's motion frame by frame. A frame jumps when its step is over 4 px and over 1.3 times the next
 * frame's and, unless the motion starts on it, the previous frame's: a pop at launch, or a motion cut off and restarted
 * from elsewhere. An element that disappears before its motion has come to rest vanished mid-motion.
 */
export function analyse(frames: readonly Frame[]): Motion {
  const steps = frames.map((frame, i) => {
    const before = frames[i - 1]?.drawn;
    if (frame.drawn === null || before === null || before === undefined) return 0;
    const [now, then] = [centre(frame.drawn), centre(before)];
    return Math.hypot(now.x - then.x, now.y - then.y);
  });
  const step = (i: number): number => steps[i] ?? 0;
  const first = steps.findIndex((s) => s >= STILL);
  const jumps: Jump[] = [];
  frames.forEach((frame, i) => {
    const s = step(i);
    if (frame.drawn === null && frames[i - 1]?.drawn != null && step(i - 1) > SETTLING) {
      jumps.push({ frame: i, t: frame.t, kind: "vanished", step: 0 });
    } else if (s > SMALL && s > RATIO * step(i + 1) && (i === first || s > RATIO * step(i - 1))) {
      jumps.push({ frame: i, t: frame.t, kind: "jump", step: s });
    }
  });
  return {
    steps,
    launchRatio: first < 0 ? null : step(first) / Math.max(step(first + 1), Number.EPSILON),
    largestStep: Math.max(0, ...steps),
    jumps,
  };
}
