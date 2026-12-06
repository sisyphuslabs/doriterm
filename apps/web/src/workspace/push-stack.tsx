import { MOTION, reducedMotion } from "@doriface/ui";
import { createContext, type ReactNode, useContext, useLayoutEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { motionsOf } from "./motion-target.ts";
import {
  COVERED_SHADE,
  coveredAt,
  finite,
  PARALLAX_X,
  pushScreensOf,
  readArrival,
  runMotion,
  shade,
} from "./push-motion.ts";

export { COVERED_SHADE, PARALLAX } from "./push-motion.ts";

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
      const arrival = layer.role === "leaving" && move === "pop" ? readArrival(element) : null;
      const swipeAnims =
        layer.role === "leaving" && move === "swipe"
          ? [...element.getAnimations(), ...pushScreensOf(element).flatMap((s) => s.getAnimations())]
          : [];
      return [{ layer, element, arrival, swipeAnims }];
    });
    // A screen that comes back while it still moves turns around where it is drawn (`from` read it above).
    const turning = current !== undefined && currentAnims !== null ? motionsOf(current) : null;
    turning?.retarget(currentAnims ?? []);
    for (const focused of blurs) focused.blur();
    if (current !== undefined && turning !== null) {
      for (const over of current.querySelectorAll(":scope > [data-shade]")) over.remove();
      delete current.dataset["moving"];
    }
    for (const { layer, element, arrival, swipeAnims } of plans) {
      const generation = motionsOf(element).retarget();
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
      // A later move that takes this screen back (Back while it is still covered) ends this one: it drops nothing.
      motionsOf(element).whenDone(generation, finite(waitFor), () => drop(layer.id));
    }
    turning?.rest();
  }, [state]);
  // The peek in the page now, read by a swipe that starts while the last one's spring still holds it under the screen.
  const peekingNow = useRef(peeking);
  peekingNow.current = peeking;
  const peek = useMemo<PeekBack>(
    () => ({
      show: () => {
        if (back === null) return null;
        // A swipe that grabs the screen again takes the screen under it as it is: no new mount of it mid-touch.
        const mounted = peekingNow.current === null ? undefined : elements.current.get(peekingNow.current);
        if (mounted !== undefined) return mounted;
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
