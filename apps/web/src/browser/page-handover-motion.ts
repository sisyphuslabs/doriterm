import { type DurationToken, type EaseToken, motionTiming, reducedMotion } from "@doriface/ui";
import styles from "./page-handover.module.css";

// How the strip over a handed page moves (DESIGN.md 6, Page hand-over). Every length is a whole number of a token's, so
// the Animation style scales it, and only transform, clip-path and opacity play. Under reduced motion all of it is a fade.

/** `times` a token's duration on a token's curve, beginning `delay` card arrivals after the start. */
const beat = (times: number, duration: DurationToken, ease: EaseToken, delay = 0): KeyframeAnimationOptions => {
  const timing = motionTiming(duration, ease);
  return { ...timing, duration: timing.duration * times, delay: motionTiming("card", ease).duration * delay };
};

type Part = "body" | "pointer" | "hand" | "halo" | "check" | "token" | "give";

const partOf = (strip: HTMLElement, part: Part): HTMLElement => {
  const found = strip.querySelector<HTMLElement>(`[data-part="${part}"]`);
  if (found === null) throw new Error(`the hand-over strip has no ${part}`);
  return found;
};

/** The middle of `part` in the strip's own coordinates, where it rests whatever is moving it now. */
const middleOf = (strip: HTMLElement, part: Part): readonly [x: number, y: number] => {
  let [x, y] = [0, 0];
  const element = partOf(strip, part);
  for (let at: Element | null = element; at instanceof HTMLElement && at !== strip; at = at.offsetParent) {
    x += at.offsetLeft;
    y += at.offsetTop;
  }
  return [x + element.offsetWidth / 2, y + element.offsetHeight / 2];
};

const at = ([x, y]: readonly [x: number, y: number], scale = 1): string => `translate(${x}px, ${y}px) scale(${scale})`;

/** Lays an element over the strip's pane until `play`'s motion on it ends. */
function overPane(
  strip: HTMLElement,
  look: "light" | "glow",
  play: (over: HTMLElement, pane: HTMLElement) => Animation,
) {
  const pane = strip.closest<HTMLElement>("[data-pane]");
  if (pane === null) return;
  const over = strip.ownerDocument.createElement("div");
  over.className = styles[look] ?? "";
  over.inert = true;
  pane.append(over);
  const remove = (): void => over.remove();
  play(over, pane).finished.then(remove, remove);
}

/** One light runs once round the pane: out from the strip's hand as the person gets the page, back from the button. */
function light(strip: HTMLElement, back: boolean, delay: number): void {
  overPane(strip, "light", (over, pane) => {
    over.toggleAttribute("data-back", back);
    const wheel = over.appendChild(strip.ownerDocument.createElement("div"));
    // A turning square covers the pane at every angle once its side is the pane's diagonal.
    const side = `${Math.hypot(pane.offsetWidth, pane.offsetHeight) + 8}px`;
    Object.assign(wheel.style, { width: side, height: side });
    const turn = beat(4, "split", "layout", delay);
    const from = back ? 60 : -60;
    wheel.animate([{ transform: `rotate(${from}deg)` }, { transform: `rotate(${from + (back ? -360 : 360)}deg)` }], {
      ...turn,
      fill: "both",
    });
    return over.animate([{ opacity: 0 }, { opacity: 1, offset: 0.12 }, { opacity: 1, offset: 0.66 }, { opacity: 0 }], {
      ...turn,
      easing: "linear",
      fill: "both",
    });
  });
}

/** The strip comes, the agent's pointer goes into its hand and the light runs round the pane. */
export function arrive(strip: HTMLElement): readonly Animation[] {
  const body = partOf(strip, "body");
  if (reducedMotion()) return [body.animate([{ opacity: 0 }, { opacity: 1 }], beat(1, "standard", "out"))];
  light(strip, false, 0.25);
  overPane(strip, "glow", (over) =>
    over.animate([{ opacity: 0 }, { opacity: 1, offset: 0.12 }, { opacity: 0 }], beat(6, "card", "out")),
  );
  const token = middleOf(strip, "token");
  return [
    body.animate([{ transform: "translateY(-100%)" }, { transform: "none" }], beat(1, "spring-sheet", "spring-sheet")),
    // From under the page, which nothing is drawn over: the strip clips the pointer at its lower edge.
    partOf(strip, "pointer").animate(
      [
        { transform: at([strip.clientWidth * 0.4, strip.clientHeight]), opacity: 1 },
        { transform: at(token, 0.8), opacity: 1, offset: 0.8 },
        { transform: at(token, 0.4), opacity: 0 },
      ],
      { ...beat(2, "card", "layout", 0.25), fill: "backwards" },
    ),
    partOf(strip, "hand").animate(
      [
        { transform: "scale(0.5)", opacity: 0 },
        { transform: "none", opacity: 1 },
      ],
      {
        ...beat(1, "card", "enter", 1.5),
        fill: "backwards",
      },
    ),
  ];
}

const turned = (degrees: number, offset: number): Keyframe => ({ transform: `rotate(${degrees}deg)`, offset });

/** The hand moves twice, once with a ring, and rests: from here on nothing in the strip moves while the person works. */
export function ask(strip: HTMLElement): void {
  if (reducedMotion()) return;
  partOf(strip, "hand").animate(
    [
      turned(0, 0),
      turned(13, 0.125),
      turned(-13, 0.375),
      turned(0, 0.5),
      turned(8, 0.625),
      turned(-8, 0.875),
      turned(0, 1),
    ],
    beat(4, "standard", "in-out"),
  );
  partOf(strip, "halo").animate(
    [
      { transform: "none", opacity: 0.65 },
      { transform: "scale(1.55)", opacity: 0 },
    ],
    beat(5, "standard", "out"),
  );
}

/**
 * The page goes back: the check is drawn, the light runs back and the pointer comes out of the button; then the strip
 * leaves. The last motion returned is that leaving: the strip's space closes only once it has ended.
 */
export function leave(strip: HTMLElement): readonly Animation[] {
  const body = partOf(strip, "body");
  const read = 4;
  if (reducedMotion())
    return [body.animate([{ opacity: 1 }, { opacity: 0 }], { ...beat(1, "standard", "out", read), fill: "forwards" })];
  light(strip, true, 0.75);
  const give = middleOf(strip, "give");
  return [
    partOf(strip, "check").animate([{ clipPath: "inset(0 100% 0 0)" }, { clipPath: "inset(0)" }], {
      ...beat(1.5, "standard", "out", 0.5),
      fill: "backwards",
    }),
    partOf(strip, "pointer").animate(
      [
        { transform: at(give, 0.4), opacity: 0 },
        { transform: at([give[0], give[1] + 4]), opacity: 1, offset: 0.25 },
        { transform: at([strip.clientWidth * 0.5, strip.clientHeight + 4]), opacity: 1 },
      ],
      { ...beat(2.5, "card", "layout", 1.5), fill: "backwards" },
    ),
    body.animate([{ transform: "none" }, { transform: "translateY(-100%)" }], {
      ...beat(1, "layout", "in-out", read),
      // Ended while its words are still on their way out: the page then comes up over them, never over an empty space.
      iterations: 0.46,
      fill: "forwards",
    }),
  ];
}
