import type { TransitionSource } from "@doriface/ui";
import { useRouter, useRouterState } from "@tanstack/react-router";
import { useLayoutEffect, useRef } from "react";
import type { PhoneRoute } from "../workspace/phone-route.ts";
const ENTRY_KEY = "__TSR_key";

function capture(place: PhoneRoute, trigger: Element | null): TransitionSource {
  const desktop = document.querySelector<HTMLElement>("[data-keyboard-mode]");
  const element = trigger ?? document.querySelector('[data-focused="true"], [data-push-layer="current"]') ?? desktop;
  return {
    element: element ? new WeakRef(element) : null,
    rect: element?.getBoundingClientRect() ?? null,
    view: desktop ? "desktop" : place.section,
    tab: desktop?.dataset["activeTab"] ?? place.panel?.tab ?? place.terminal ?? place.section,
    space: desktop?.dataset["activeSpace"] ?? place.space,
    pane: desktop?.dataset["activePane"] ?? place.panel?.pane ?? place.terminal,
  };
}

/** Snapshot before lazy route loading or focus transfer. Never serialize DOM handles into history. */
export function useRouteSource(place: PhoneRoute): TransitionSource | null {
  const router = useRouter();
  const location = useRouterState({ select: (state) => state.location });
  const pending = useRef<{ readonly key: string | undefined; readonly source: TransitionSource } | null>(null);
  useLayoutEffect(() => {
    let trigger: Element | null = null;
    const clicked = (event: MouseEvent) => {
      const target =
        event.target instanceof Element ? event.target.closest('a,button,[role="option"],[role="menuitem"]') : null;
      trigger = target;
      setTimeout(() => {
        if (trigger === target) trigger = null;
      }, 0);
    };
    document.addEventListener("click", clicked, true);
    const unsubscribe = router.subscribe("onBeforeNavigate", ({ toLocation }) => {
      pending.current = { key: toLocation.state[ENTRY_KEY], source: capture(place, trigger) };
    });
    return () => {
      unsubscribe();
      document.removeEventListener("click", clicked, true);
    };
  }, [router, place]);
  const entry = pending.current;
  return entry && entry.key === location.state[ENTRY_KEY] ? entry.source : null;
}
