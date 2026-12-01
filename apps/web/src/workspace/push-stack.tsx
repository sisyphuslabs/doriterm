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

/** Dims `layer` by a black shade over it whose opacity plays `from` to `to`, on the compositor; it goes with the motion. */
function shade(layer: HTMLElement, [from, to]: readonly [number, number], timing: MotionTiming): Animation {
  const over = layer.ownerDocument.createElement("div");
  over.dataset["shade"] = "";
  over.style.cssText = "position:absolute;inset:0;background:#000;pointer-events:none;z-index:2147483647;";
  layer.append(over);
  const motion = over.animate([{ opacity: from }, { opacity: to }], { ...timing, fill: "forwards" });
  const remove = (): void => over.remove();
  motion.finished.then(remove, remove);
  return motion;
}

/**
 * Settles once every motion on `layer` and inside it has ended, however it ended: its slide, its shade and an edge
 * swipe's slide of the screen in it. A motion that never ends (a working agent's spinner) is not waited for.
 */
const settled = (layer: HTMLElement): Promise<unknown> =>
  Promise.allSettled(
    layer
      .getAnimations({ subtree: true })
      .filter((motion) => motion.effect?.getComputedTiming().endTime !== Number.POSITIVE_INFINITY)
      .map((motion) => motion.finished),
  );

/**
 * Where a covered screen is drawn by the push still covering it, its slide and its shade; null when no push moves it.
 * A Back during that push returns the screen from there instead of from a third of the way off.
 */
function coveredAt(layer: HTMLElement): { readonly transform: string; readonly shade: number } | null {
  if (layer.dataset["moving"] === undefined) return null;
  const over = layer.querySelector(":scope > [data-shade]");
  return {
    transform: getComputedStyle(layer).transform,
    shade: over === null ? COVERED_SHADE : Number(getComputedStyle(over).opacity),
  };
}

/**
 * Ends the slide a pushed screen in `layer` is still arriving on and returns how far it still had to go, in px: a Back
 * during the push takes the screen off from where it is drawn, not from where its arrival would have put it.
 */
function endArrival(layer: HTMLElement): number {
  let left = 0;
  for (const motion of layer.getAnimations({ subtree: true })) {
    if (!(motion instanceof CSSTransition) || motion.transitionProperty !== "transform") continue;
    const screen = motion.effect instanceof KeyframeEffect ? motion.effect.target : null;
    if (!(screen instanceof HTMLElement) || !screen.classList.contains("motion-push")) continue;
    left += new DOMMatrixReadOnly(getComputedStyle(screen).transform).m41;
    motion.finish();
  }
  return left;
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
  // A swipe's screen is the very one it showed under the finger, and a Back during a push returns to the very screen that
  // push is still covering; any other arrival is a mount of its own, even of a screen still sliding away (it went on
  // without it: a terminal kept while its line was down missed what it printed).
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
 * to. Every screen is the screen itself, kept mounted for the length of its motion: nothing is copied, nothing is laid
 * out twice, and a list keeps its scroll because it never leaves the page (#3090).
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
    // Read before the screen in view drops what its push left on it, below.
    const from = move === "pop" && current !== undefined ? coveredAt(current) : null;
    for (const layer of state.layers) {
      const element = elements.current.get(layer.id);
      if (element === undefined) continue;
      if (layer.role === "current") {
        // A screen back in view keeps nothing of the motion that took it away (a push's cover holds its end state).
        if (element.dataset["moving"] !== undefined) {
          for (const motion of element.getAnimations()) motion.cancel();
          for (const over of element.querySelectorAll(":scope > [data-shade]")) over.remove();
        }
        delete element.dataset["moving"];
        continue;
      }
      if (element.dataset["moving"] !== undefined) continue;
      element.dataset["moving"] = "";
      // Out of reach while it moves: its cover takes every pointer, and focus leaves it (and cannot come back, below).
      const focused = element.ownerDocument.activeElement;
      if (focused instanceof HTMLElement && element.contains(focused)) focused.blur();
      if (layer.role === "under" && move === "push") {
        element.animate([{ transform: "none" }, { transform: `translateX(${-PARALLAX * 100}%)` }], {
          ...MOTION.push,
          fill: "forwards",
        });
        shade(element, [0, COVERED_SHADE], MOTION.push);
      } else if (layer.role === "leaving" && move === "pop") {
        element.animate([{ transform: `translateX(${endArrival(element)}px)` }, { transform: "translateX(100%)" }], {
          ...MOTION.back,
          fill: "forwards",
        });
        if (current !== undefined) {
          current.animate(
            [{ transform: from?.transform ?? `translateX(${-PARALLAX * 100}%)` }, { transform: "none" }],
            MOTION.back,
          );
          shade(current, [from?.shade ?? COVERED_SHADE, 0], MOTION.back);
        }
      }
      const id = layer.id;
      settled(element).then(() => drop(id));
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
  // Every layer has one box whatever its role, all in one cell of this grid in their order (positioned, so a moving
  // one paints in that order too): a push or Back changes a layer's role, never its layout or its style, so the covered
  // list is not styled again under the arriving screen (#3180). The grid clips a screen sliding off. A layer out of view
  // is kept out of reach without `inert` (which restyles the whole screen it is set on): a cover over it takes every
  // pointer, focus that lands in it is dropped, and assistive tech skips it (aria-hidden).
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
            style={layer.role === "peek" ? { transform: `translateX(${-PARALLAX * 100}%)` } : undefined}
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
