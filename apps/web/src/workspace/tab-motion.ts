import { DURATION, MOTION, motionTiming, reducedMotion } from "@doriface/ui";

/**
 * The phone tab bar's motion (#3459 P2, #3540, #3550): the selection pill travelling to the tab pressed, plus a subtle
 * compositor-only opacity dissolve on the tab panel. Pill travel is a transform animation only on `MOTION.layout`
 * (`--duration-layout` 200 ms Natural / 150 ms Snappy, `--ease-layout` `cubic-bezier(0.22, 0.61, 0.12, 1)`, B16),
 * so the compositor plays it at the display's rate without requestAnimationFrame. Under Reduce Motion or Animation
 * style Off, travel becomes a short opacity fade in place and the panel swaps without motion.
 */

/** What a tab panel's settle uses of its element: `animate` (tests can stand one in). */
export interface PanelElement {
  animate(keyframes: Keyframe[], options: KeyframeAnimationOptions): Pick<Animation, "cancel">;
}

const panelMoves = new WeakMap<PanelElement, Pick<Animation, "cancel">>();

/**
 * Softly settles a switched tab's panel into view with an opacity-only compositor animation on `micro` / `out`
 * (120 ms Natural / 90 ms Snappy; no transform/rise, so WebKit stays light). Skipped before `data-ready` and under
 * Reduce Motion / Animation style Off.
 */
export function animateTabPanel(
  panel: PanelElement,
  ready: boolean = globalThis.document?.documentElement.hasAttribute("data-ready") ?? false,
): void {
  panelMoves.get(panel)?.cancel();
  panelMoves.delete(panel);
  if (!ready || reducedMotion()) return;
  const anim = panel.animate([{ opacity: 0.35 }, { opacity: 1 }], motionTiming("micro", "out"));
  panelMoves.set(panel, anim);
}

/** How far a segment's view travels as it comes in: enough to say which side it came from, not a page slide. */
const SEGMENT_SHIFT_PX = 12;

/**
 * A segmented control's view coming in (Devices' List and Map, a space's Terminals, Files and Changes): it fades in from
 * the side of the segment picked (`direction` 1 from the trailing side, -1 from the leading one) on the layout motion,
 * following the thumb that slides on the same curve. Compositor-only (opacity and transform); skipped before `data-ready`
 * and under Reduce Motion / Animation style Off.
 */
export function animateSegmentPanel(
  panel: PanelElement,
  direction: 1 | -1,
  ready: boolean = globalThis.document?.documentElement.hasAttribute("data-ready") ?? false,
): void {
  panelMoves.get(panel)?.cancel();
  panelMoves.delete(panel);
  if (!ready || reducedMotion()) return;
  const anim = panel.animate(
    [
      { opacity: 0, transform: `translateX(${direction * SEGMENT_SHIFT_PX}px)` },
      { opacity: 1, transform: "translateX(0)" },
    ],
    MOTION.layout,
  );
  panelMoves.set(panel, anim);
}

/**
 * Every move of the pill has a target and a generation (the Rex rule): a press while it travels retargets from where it
 * is drawn now, never from where it was going, and a late end of an older move settles nothing. The state outlives the
 * bar: the Devices tab draws its bar on another screen, so the bar is rebuilt mid-switch and the new one picks the move
 * up where the old one left it.
 */
/** What the pill's motion uses of an animation: `Element.animate` gives one, and a test can stand one in. */
export interface PillMove {
  readonly playState: AnimationPlayState;
  readonly effect: { getComputedTiming(): ComputedEffectTiming } | null;
  cancel(): void;
  addEventListener(type: "finish", listener: () => void): void;
}

/** What the pill's motion uses of the pill: its inline place and `animate`. */
export interface PillElement {
  readonly style: { transform: string; top: string };
  animate(keyframes: Keyframe[], options: KeyframeAnimationOptions): PillMove;
}

interface Travel {
  gen: number;
  anim: PillMove | null;
  /**
   * The pill that drew the last move. PushStack keeps a screen it covers or lets go of mounted for its slide, with a bar
   * of the same name, so only the owner may stop the move or hand it on as it goes (review of #3507).
   */
  owner: PillElement | null;
  /** The running move's ends (equal at rest); null before the pill was ever placed. */
  from: number | null;
  to: number | null;
  /** Where the pill was drawn when its bar went away, and when; a bar built right after carries the move on from it. */
  left: { readonly x: number; readonly at: number } | null;
}

/** A pill's resting place in its bar: where its box goes, measured once per layout of the bar, not per press. */
export interface PillSlot {
  readonly x: number;
  readonly y: number;
}

/** One travel per bar (the lists' bar, a space's bar), so a bar never carries on another bar's pill. */
const travels = new Map<string, Travel>();
const travelOf = (bar: string): Travel => {
  const known = travels.get(bar);
  if (known !== undefined) return known;
  const made: Travel = { gen: 0, anim: null, owner: null, from: null, to: null, left: null };
  travels.set(bar, made);
  return made;
};

/** A bar rebuilt within this long of the last one going away is the same bar across a tab switch. */
const CARRY_MS = 400;

/**
 * Where the pill is drawn this frame, read off its own move rather than from layout: mid-travel, its eased progress
 * between the move's ends (the effect's `progress` is after its curve); at rest, its place. A press reads no layout.
 */
function drawnX(travel: Travel): number | null {
  const { anim, from, to } = travel;
  if (from === null || to === null) return null;
  const progress = anim?.playState === "running" ? anim.effect?.getComputedTiming().progress : null;
  return progress === null || progress === undefined ? to : from + (to - from) * progress;
}

/** Puts the pill at `slot`, travelling from where it is drawn now; `animate` false places it (a resize, a first draw). */
export function movePill(bar: string, pill: PillElement, slot: PillSlot, animate: boolean): void {
  const travel = travelOf(bar);
  const to = slot.x;
  pill.style.top = `${slot.y}px`;
  const gen = ++travel.gen;
  // A move starts where the bar it replaces drew the pill as it went, or where this pill is drawn this frame (mid-travel,
  // the animated value). A pill never placed, or one taking over from a bar still mounted under or leaving, starts at its
  // own place.
  const owns = travel.owner === pill;
  const carried = travel.left !== null && performance.now() - travel.left.at < CARRY_MS ? travel.left.x : null;
  const from = carried ?? (owns ? drawnX(travel) : null) ?? to;
  travel.left = null;
  if (owns) travel.anim?.cancel();
  travel.anim = null;
  travel.owner = pill;
  travel.from = to;
  travel.to = to;
  pill.style.transform = `translateX(${to}px)`;
  if (!animate || Math.abs(from - to) < 0.5) return;
  // Under Reduce Motion the pill does not travel: it shows at its new place with a short fade.
  if (reducedMotion()) {
    travel.anim = pill.animate([{ opacity: 0 }, { opacity: 1 }], { duration: DURATION.micro, easing: "linear" });
    return;
  }
  const anim = pill.animate(
    [{ transform: `translateX(${from}px)` }, { transform: `translateX(${to}px)` }],
    MOTION.layout,
  );
  travel.anim = anim;
  travel.from = from;
  // Only the newest move clears itself: an older one finishing late leaves the newer one alone.
  anim.addEventListener("finish", () => {
    if (gen === travel.gen) travel.anim = null;
  });
}

/** The bar is going away: remember where its pill is drawn, so a bar built for the next tab travels on from there. */
export function leavePill(bar: string, pill: PillElement): void {
  const travel = travelOf(bar);
  // A bar that no longer owns the pill (another took it over) or never placed it has nothing to hand on.
  if (travel.owner !== pill) return;
  travel.owner = null;
  const x = drawnX(travel);
  travel.left = x === null ? null : { x, at: performance.now() };
  travel.anim?.cancel();
  travel.anim = null;
  // Past CARRY_MS the next bar starts afresh, at its own place, rather than from this one's.
  travel.from = null;
  travel.to = null;
}
