import { enclosingSource, type TransitionOrigins, type TransitionSource } from "@doriface/ui";
import { useRouter, useRouterState } from "@tanstack/react-router";
import { useCallback, useLayoutEffect, useMemo, useRef } from "react";
import type { PhoneRoute } from "../workspace/phone-route.ts";

const ENTRY_KEY = "__TSR_key";

function snapshot(place: PhoneRoute, trigger: Element | null): TransitionSource {
  const desktop = document.querySelector<HTMLElement>("[data-keyboard-mode]");
  const element = trigger ?? document.querySelector('[data-focused="true"], [data-push-layer="current"]') ?? desktop;
  const parent = enclosingSource(trigger);
  return {
    element: element ? new WeakRef(element) : null,
    rect: element?.getBoundingClientRect() ?? null,
    view: parent?.view ?? (desktop ? "desktop" : place.section),
    tab: parent?.tab ?? desktop?.dataset["activeTab"] ?? place.panel?.tab ?? place.terminal ?? place.section,
    space: parent?.space ?? desktop?.dataset["activeSpace"] ?? place.space,
    pane: parent?.pane ?? desktop?.dataset["activePane"] ?? place.panel?.pane ?? place.terminal,
  };
}

/** A route can outlive its opening event. A local popup gets only the current action, never a past route's gear. */
export function useRouteSource(place: PhoneRoute): TransitionOrigins {
  const router = useRouter();
  const key = useRouterState({ select: (state) => state.location.state[ENTRY_KEY] });
  const pending = useRef<{ readonly key: string | undefined; readonly source: TransitionSource } | null>(null);
  const action = useRef<TransitionSource | null>(null);
  const capture = useCallback(
    (anchor?: Element | null) => (anchor ? snapshot(place, anchor) : (action.current ?? snapshot(place, null))),
    [place],
  );
  useLayoutEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const opening = (event: Event) => {
      const target =
        event.target instanceof Element
          ? event.target.closest('a,button,[role="option"],[role="menuitem"],[aria-haspopup]')
          : null;
      // Snapshot before the action can remove the row or move focus into its destination.
      action.current = target ? snapshot(place, target) : null;
      clearTimeout(timer);
      timer = setTimeout(() => {
        action.current = null;
      }, 0);
    };
    document.addEventListener("click", opening, true);
    document.addEventListener("contextmenu", opening, true);
    const unsubscribe = router.subscribe("onBeforeNavigate", ({ toLocation }) => {
      pending.current = { key: toLocation.state[ENTRY_KEY], source: capture() };
    });
    return () => {
      clearTimeout(timer);
      action.current = null;
      unsubscribe();
      document.removeEventListener("click", opening, true);
      document.removeEventListener("contextmenu", opening, true);
    };
  }, [router, place, capture]);
  const entry = pending.current;
  const route = entry && entry.key === key ? entry.source : null;
  return useMemo(() => ({ route, capture }), [route, capture]);
}
