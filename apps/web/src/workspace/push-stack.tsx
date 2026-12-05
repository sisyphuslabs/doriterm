import { MOTION, type MotionTiming, reducedMotion } from "@doriface/ui";
import { createContext, type ReactNode, useContext, useLayoutEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";

/** How far the covered screen moves while a screen is pushed over it, as a share of its width: a third, as on iOS. */
export const PARALLAX = 0.3;
/**
 * The covered screen dims as it is covered, as on iOS, by a black shade at this opacity over it (brightness 0.85); it is
 * under an opaque screen, so no text crosses text.
 */
export const COVERED_SHADE = 0.15;
const PARALLAX_X = `translateX(${-PARALLAX * 100}%)`;

/** A phone screen: what it draws, the identity it keeps across renders, and the screen its Back returns to. */
export interface PhoneScreen {
  readonly key: string;
  readonly node: ReactNode;
  /** Whether this screen was reached by a push: only a push slides the screen it covers away. */
  readonly pushed: boolean;
  readonly back: PhoneScreen | null;
}

/**
 * current: the screen in view. under: the screen a push is covering, until the push lands. leaving: the screen Back
 * took away, until it has slid off. peek: the screen Back would return to, shown under an edge swipe while it is drawn.
 */
type Role = "current" | "under" | "leaving" | "peek";

interface Layer {
  /** This mount of the screen: a screen that comes back while its last mount still slides away is a new mount. */
  readonly id: string;
  readonly key: string;
  readonly node: ReactNode;
  readonly role: Role;
}

/** The edge swipe's handle on the screen under the one it drags (edge-swipe-back.ts). */
export interface PeekBack {
  /** Mounts the screen Back returns to under the current one, now, and returns its layer; null when there is none. */
  readonly show: () => HTMLElement | null;
  readonly hide: () => void;
}

/** The peek of the screens under a swipe: the screen stack's, and the workspace's under the phone's Settings sheet. */
export const PeekContext = createContext<PeekBack | null>(null);

/** The peek for a swipe from a screen inside a stack or a sheet; null outside both. */
export const usePeekBack = (): PeekBack | null => useContext(PeekContext);

/** Back's motion: it plays on touch screens only, as the push's own cover does on every screen. */
const backMoves = (): boolean => matchMedia("(pointer: coarse)").matches && !reducedMotion();
const motionReady = (): boolean => document.documentElement.hasAttribute("data-ready") && !reducedMotion();

const layerMotions = new WeakMap<HTMLElement, Set<Animation>>();

function trackMotion(layer: HTMLElement, motion: Animation): Animation {
  const set = layerMotions.get(layer) ?? new Set();
  layerMotions.set(layer, set.add(motion));
  const forget = (): void => void set.delete(motion);
  motion.finished.then(forget, forget);
  return motion;
}

function runMotion(layer: HTMLElement, keyframes: Keyframe[], timing: MotionTiming, fill?: FillMode): Animation {
  return trackMotion(layer, layer.animate(keyframes, fill === undefined ? timing : { ...timing, fill }));
}

/** Dims `layer` by a black shade over it whose opacity plays `from` to `to`, on the compositor; it goes with the motion. */
function shade(layer: HTMLElement, [from, to]: readonly [number, number], timing: MotionTiming): Animation {
  const over = layer.ownerDocument.createElement("div");
  over.dataset["shade"] = "";
  over.style.cssText = "position:absolute;inset:0;background:#000;pointer-events:none;z-index:2147483647;";
  layer.append(over);
  const motion = over.animate([{ opacity: from }, { opacity: to }], { ...timing, fill: "forwards" });
  const remove = (): void => over.remove();
  motion.finished.then(remove, remove);
  return trackMotion(layer, motion);
}

/** Direct `.motion-push` screens inside `layer` (depth <= 2), avoiding subtree walks over spinners or terminal cells. */
const pushScreensOf = (layer: HTMLElement): HTMLElement[] => [
  ...(layer.classList.contains("motion-push") ? [layer] : []),
  ...layer.querySelectorAll<HTMLElement>(":scope > .motion-push, :scope > * > .motion-push"),
];

const isArrivalTransition = (motion: Animation, screen: HTMLElement): boolean =>
  typeof CSSTransition !== "undefined" &&
  motion instanceof CSSTransition &&
  motion.transitionProperty === "transform" &&
  motion.effect instanceof KeyframeEffect &&
  motion.effect.target === screen;

/** Settles once every finite motion in `animations` ends; infinite motions (spinners) are skipped. */
const settled = (animations: readonly Animation[]): Promise<unknown> =>
  Promise.allSettled(
    animations
      .filter((motion) => motion.effect?.getComputedTiming().endTime !== Number.POSITIVE_INFINITY)
      .map((motion) => motion.finished),
  );

/** Where a covered screen is drawn by the push still covering it, or null when idle. */
function coveredAt(layer: HTMLElement): { readonly transform: string; readonly shade: number } | null {
  if (layer.dataset["moving"] === undefined) return null;
  const over = layer.querySelector(":scope > [data-shade]");
  return {
    transform: getComputedStyle(layer).transform,
    shade: over === null ? COVERED_SHADE : Number(getComputedStyle(over).opacity),
  };
}

interface Arrival {
  readonly left: number;
  readonly finish: Animation[];
  readonly extra: Animation[];
}

/** Reads arriving `.motion-push` transform offset and transitions before any DOM write. */
function readArrival(layer: HTMLElement): Arrival {
  let left = 0;
  const finish: Animation[] = [];
  const extra: Animation[] = [];
  for (const screen of pushScreensOf(layer)) {
    for (const motion of screen.getAnimations()) {
      if (isArrivalTransition(motion, screen)) {
        left += new DOMMatrixReadOnly(getComputedStyle(screen).transform).m41;
        finish.push(motion);
      } else extra.push(motion);
    }
  }
  return { left, finish, extra };
}

type Move = "push" | "pop" | "swipe" | "replace";

let mounts = 0;
const mountOf = (key: string): string => `${key}#${++mounts}`;

function moveOf(screen: PhoneScreen, was: PhoneScreen, peeking: boolean): Move {
  if (peeking && was.back?.key === screen.key) return "swipe";
  if (was.back?.key === screen.key) return backMoves() ? "pop" : "replace";
  return screen.pushed && motionReady() ? "push" : "replace";
}

/** The layers after a move from `was` to `screen`: no layer moves in the page, so no scrolled list loses its place. */
function moved(layers: readonly Layer[], screen: PhoneScreen, move: Move, peek: string | null): Layer[] {
  const covered =
    move === "pop" ? layers.find((layer) => layer.role === "under" && layer.key === screen.key) : undefined;
  const id = move === "swipe" && peek !== null ? peek : (covered?.id ?? mountOf(screen.key));
  const current: Layer = { id, key: screen.key, node: screen.node, role: "current" };
  const kept = layers.filter((layer) => layer.role === "current");
  switch (move) {
    case "push":
      return [
        ...kept.map((layer): Layer => ({ id: layer.id, key: layer.key, node: layer.node, role: "under" })),
        current,
      ];
    case "pop":
    case "swipe":
      return [
        current,
        ...kept.map((layer): Layer => ({ id: layer.id, key: layer.key, node: layer.node, role: "leaving" })),
      ];
    case "replace":
      return [current];
  }
}

/**
 * The phone's screens as iOS keeps them (DESIGN.md 6, Push): a pushed screen slides in over the real screen it covers,
 * which moves a third of the way off and dims under it, and Back slides the screen off over the real screen it returns
 * to. Every screen is mounted once per visit (#3090) and animates on the compositor.
 */
export function PushStack({ screen }: { readonly screen: PhoneScreen }) {
  const [state, setState] = useState<{
    readonly was: PhoneScreen;
    readonly layers: readonly Layer[];
    readonly move: Move;
  }>(() => ({
    was: screen,
    layers: [{ id: mountOf(screen.key), key: screen.key, node: screen.node, role: "current" }],
    move: "replace",
  }));
  const [peeking, setPeeking] = useState<string | null>(null);
  let { layers } = state;
  if (state.was.key !== screen.key) {
    const move = moveOf(screen, state.was, peeking !== null);
    layers = moved(layers, screen, move, peeking);
    setState({ was: screen, layers, move });
    if (peeking !== null) setPeeking(null);
  } else if (state.was !== screen) {
    layers = layers.map((layer): Layer =>
      layer.role === "current" ? { id: layer.id, key: layer.key, node: screen.node, role: "current" } : layer,
    );
    setState({ was: screen, layers, move: state.move });
  }
  const back = screen.back;
  const shown: readonly Layer[] =
    peeking !== null && back !== null
      ? [{ id: peeking, key: back.key, node: back.node, role: "peek" }, ...layers]
      : layers;
  const elements = useRef(new Map<string, HTMLElement>());
  const drop = (id: string): void =>
    setState((now) => ({ ...now, layers: now.layers.filter((layer) => layer.id !== id || layer.role === "current") }));
  useLayoutEffect(() => {
    const { move } = state;
    const returning = state.layers.find((each) => each.role === "current");
    const current = returning === undefined ? undefined : elements.current.get(returning.id);
    // Read phase: gather computed styles and direct animations BEFORE any DOM mutations.
    const from = move === "pop" && current !== undefined ? coveredAt(current) : null;
    const currentAnims =
      current !== undefined && current.dataset["moving"] !== undefined ? current.getAnimations() : null;
    const blurs: HTMLElement[] = [];
    const plans = state.layers.flatMap((layer) => {
      const element = elements.current.get(layer.id);
      if (element === undefined || layer.role === "current" || element.dataset["moving"] !== undefined) return [];
      const focused = element.ownerDocument.activeElement;
      if (focused instanceof HTMLElement && element.contains(focused)) blurs.push(focused);
      const arrival = layer.role === "leaving" && move === "pop" && from !== null ? readArrival(element) : null;
      const swipeAnims =
        layer.role === "leaving" && move === "swipe"
          ? [...element.getAnimations(), ...pushScreensOf(element).flatMap((s) => s.getAnimations())]
          : [];
      return [{ layer, element, arrival, swipeAnims }];
    });
    for (const focused of blurs) focused.blur();
    if (current !== undefined && currentAnims !== null) {
      for (const motion of layerMotions.get(current) ?? []) motion.cancel();
      for (const motion of currentAnims) motion.cancel();
      for (const over of current.querySelectorAll(":scope > [data-shade]")) over.remove();
      delete current.dataset["moving"];
    }
    for (const { layer, element, arrival, swipeAnims } of plans) {
      element.dataset["moving"] = "";
      for (const motion of arrival?.finish ?? []) motion.finish();
      const waitFor = arrival ? [...arrival.extra] : [...swipeAnims];
      if (layer.role === "under" && move === "push") {
        waitFor.push(
          runMotion(element, [{ transform: "none" }, { transform: PARALLAX_X }], MOTION.push, "forwards"),
          shade(element, [0, COVERED_SHADE], MOTION.push),
        );
      } else if (layer.role === "leaving" && move === "pop") {
        waitFor.push(
          runMotion(
            element,
            [{ transform: `translateX(${arrival?.left ?? 0}px)` }, { transform: "translateX(100%)" }],
            MOTION.back,
            "forwards",
          ),
        );
        if (current !== undefined) {
          runMotion(current, [{ transform: from?.transform ?? PARALLAX_X }, { transform: "none" }], MOTION.back);
          shade(current, [from?.shade ?? COVERED_SHADE, 0], MOTION.back);
        }
      }
      void settled(waitFor).then(() => drop(layer.id));
    }
  }, [state]);
  const peek = useMemo<PeekBack>(
    () => ({
      show: () => {
        if (back === null) return null;
        const id = mountOf(back.key);
        flushSync(() => setPeeking(id));
        return elements.current.get(id) ?? null;
      },
      hide: () => setPeeking(null),
    }),
    [back],
  );
  // Every layer has one box in one grid cell in stack order (#3180): no copy, no inert restyle; a cover blocks input.
  return (
    <PeekContext value={peek}>
      <div data-push-stack className="grid overflow-clip">
        {shown.map((layer) => (
          <div
            key={layer.id}
            ref={(element) => {
              if (element === null) elements.current.delete(layer.id);
              else elements.current.set(layer.id, element);
            }}
            data-push-layer={layer.role}
            className="relative col-start-1 row-start-1 min-w-0"
            style={layer.role === "peek" ? { transform: PARALLAX_X } : undefined}
            aria-hidden={layer.role === "current" ? undefined : true}
            onFocusCapture={
              layer.role === "current"
                ? undefined
                : (event) => {
                    if (event.target instanceof HTMLElement) event.target.blur();
                  }
            }
          >
            {layer.node}
            {layer.role === "current" ? null : <div data-layer-cover className="absolute inset-0 z-[2147483647]" />}
          </div>
        ))}
      </div>
    </PeekContext>
  );
}
