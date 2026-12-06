/** Keys a keyframe carries that are not animated properties. */
const NOT_PROPERTIES = new Set(["offset", "easing", "composite", "computedOffset"]);

const cssName = (property: string): string => property.replace(/[A-Z]/g, (upper) => `-${upper.toLowerCase()}`);

/** What `element.style` held for `property` before a commit wrote over it, to put back once the next move takes over. */
interface Kept {
  readonly style: CSSStyleDeclaration;
  readonly property: string;
  readonly value: string;
  readonly priority: string;
}

/** One property of a running move: where it has the element drawn now, and what the element's own style held. */
interface Drawn extends Kept {
  readonly now: string;
}

/** Where `motion` has its element drawn now, property by property; nothing for a move on no element on the page. */
function drawnBy(motion: Animation): Drawn[] {
  const effect = motion.effect;
  const target = effect instanceof KeyframeEffect ? effect.target : null;
  if (!(effect instanceof KeyframeEffect) || !(target instanceof HTMLElement) || !target.isConnected) return [];
  const { style } = target;
  const computed = getComputedStyle(target);
  const properties = new Set(
    effect.getKeyframes().flatMap((frame) => Object.keys(frame).filter((key) => !NOT_PROPERTIES.has(key))),
  );
  return [...properties].map((property): Drawn => {
    const name = cssName(property);
    return {
      style,
      property: name,
      value: style.getPropertyValue(name),
      priority: style.getPropertyPriority(name),
      now: computed.getPropertyValue(name),
    };
  });
}

/**
 * Stops `motions` where they have their elements drawn now: each one's current values are written to its element's
 * style and it is cancelled, so the element stays put until the next move starts from there (what WAAPI's commitStyles
 * does, one motion at a time). Every value is read before any is written: commitStyles works out the page's style for
 * each call, and after the first one's write that is a whole style pass per motion. Returns what each element's style
 * held before, to put back.
 */
function stopWhereDrawn(motions: readonly Animation[]): Kept[] {
  const drawn = motions.flatMap(drawnBy);
  for (const { style, property, now } of drawn) style.setProperty(property, now);
  for (const motion of motions) motion.cancel();
  return drawn;
}

/**
 * The moves one element plays, as Rex plays them (DESIGN.md 6, Retarget): every move has a target and a generation. A
 * new command neither waits for the move under way nor queues behind it: `retarget` stops it where it is drawn and opens
 * the next generation, the caller reads where the element is drawn now and starts the new move from there with `play`,
 * and only the newest generation's end settles anything (`whenDone`).
 */
export class MotionTarget {
  #generation = 0;
  readonly #playing = new Set<Animation>();
  #kept: Kept[] = [];

  get generation(): number {
    return this.#generation;
  }

  /** Whether a move of this element still holds it: one playing, or one that ended filling forwards. */
  get moving(): boolean {
    return this.#playing.size > 0;
  }

  /**
   * Stops every move this element plays, and `others` (moves started on it elsewhere), where they have it drawn, and
   * opens the next generation, which it returns. What was drawn stays in the element's style until `play` or `rest`.
   */
  retarget(others: Iterable<Animation> = []): number {
    this.#kept.push(...stopWhereDrawn([...new Set([...this.#playing, ...others])]));
    this.#playing.clear();
    return ++this.#generation;
  }

  /**
   * Plays `motion` as a move of the current generation; the values `retarget` held give way to it. A move that fills
   * forwards still holds the element once it ends, so it stays this element's until the next `retarget` or `stop`.
   */
  play(motion: Animation): Animation {
    this.#playing.add(motion);
    const fill = motion.effect?.getTiming().fill;
    const forget = (): void => void this.#playing.delete(motion);
    if (fill === "forwards" || fill === "both") motion.finished.catch(forget);
    else motion.finished.then(forget, forget);
    this.rest();
    return motion;
  }

  /** Puts back the style a `retarget` wrote over, when no move follows it: the element goes where its layout puts it. */
  rest(): void {
    for (const { style, property, value, priority } of this.#kept.toReversed()) {
      if (value === "") style.removeProperty(property);
      else style.setProperty(property, value, priority);
    }
    this.#kept = [];
  }

  /** Ends every move at once and opens the next generation: the element is at rest, and no older end settles anything. */
  stop(): void {
    for (const motion of this.#playing) motion.cancel();
    this.#playing.clear();
    this.rest();
    this.#generation += 1;
  }

  /** Runs `settle` once every motion in `motions` has ended, if no newer generation began in the meantime. */
  whenDone(generation: number, motions: readonly Animation[], settle: () => void): void {
    void this.#settleAfter(generation, motions, settle);
  }

  async #settleAfter(generation: number, motions: readonly Animation[], settle: () => void): Promise<void> {
    await Promise.allSettled(motions.map((motion) => motion.finished));
    if (generation === this.#generation) settle();
  }
}

const targets = new WeakMap<Element, MotionTarget>();

/** The moves of `element`, one MotionTarget per element for every module that moves it. */
export function motionsOf(element: Element): MotionTarget {
  const known = targets.get(element);
  if (known !== undefined) return known;
  const made = new MotionTarget();
  targets.set(element, made);
  return made;
}
