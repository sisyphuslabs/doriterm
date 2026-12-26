import { enclosingSource, type TransitionOrigins, type TransitionSource } from "@doriface/ui";
import { useRouter, useRouterState } from "@tanstack/react-router";
import {
  createContext,
  type RefObject,
  use,
  useCallback,
  useInsertionEffect,
  useLayoutEffect,
  useMemo,
  useRef,
} from "react";
import type { PhoneNavigation } from "../workspace/use-phone-route.ts";

const ENTRY_KEY = "__TSR_key";

type Place = Pick<TransitionSource, "view" | "tab" | "space" | "pane">;
export const SourceView = createContext<RefObject<Place | null> | null>(null);

/** Layout owns the real tab and pane ids. The URL alone can only tell us a terminal address. */
export function useSourceView(place: Place) {
  const active = use(SourceView);
  useLayoutEffect(() => {
    if (!active) return;
    active.current = place;
    return () => {
      active.current = null;
    };
  }, [active, place]);
}

export function phoneView(phone: PhoneNavigation): string {
  if (phone.open !== null) return "terminal";
  if (phone.panel !== null) return "panel";
  if (phone.file !== null) return "file";
  if (phone.folder !== null) return "files";
  if (phone.changes) return "changes";
  if ("devices" in phone && phone.devices) return "devices";
  return phone.space === null ? phone.section : "terminals";
}

function snapshot(place: Place | null, trigger: Element | null): TransitionSource {
  const element =
    trigger ??
    document.activeElement?.closest('dialog[open][aria-modal="true"],[role="dialog"],[data-focused="true"]') ??
    document.querySelector('[data-push-layer="current"],[data-keyboard-mode]');
  const parent = enclosingSource(element) ?? place;
  return {
    element: element ? new WeakRef(element) : null,
    rect: element?.getBoundingClientRect() ?? null,
    view: parent?.view ?? location.pathname,
    tab: parent?.tab ?? null,
    space: parent?.space ?? null,
    pane: parent?.pane ?? null,
  };
}

/** A route can outlive its opening event. A local popup gets only the current action, never a past route's gear. */
export function useTransitionSources() {
  const router = useRouter();
  const key = useRouterState({ select: (state) => state.location.state[ENTRY_KEY] });
  const active = useRef<Place | null>(null);
  const pending = useRef<{ readonly key: string | undefined; readonly source: TransitionSource } | null>(null);
  const action = useRef<TransitionSource | null>(null);
  const capture = useCallback(
    (anchor?: Element | null) =>
      anchor ? snapshot(active.current, anchor) : (action.current ?? snapshot(active.current, null)),
    [],
  );
  useLayoutEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const opening = (event: Event) => {
      const target =
        event.target instanceof Element
          ? event.target.closest('a,button,[role="option"],[role="menuitem"],[aria-haspopup]')
          : null;
      // Snapshot before the action can remove the row or move focus into its destination.
      action.current = target ? snapshot(active.current, target) : null;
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
  }, [router, capture]);
  const entry = pending.current;
  const route = entry && entry.key === key ? entry.source : null;
  // The committed route's, not a later navigation's. Refs attach after insertion effects and before layout effects.
  const shown = useRef(route);
  useInsertionEffect(() => {
    shown.current = route;
  }, [route]);
  const source = useMemo<TransitionOrigins>(() => ({ route: () => shown.current, capture }), [capture]);
  return { active, source };
}
