import { useRouterState } from "@tanstack/react-router";
import { createContext, use, useLayoutEffect, useMemo, useRef } from "react";
import { useWidthTier } from "../layout/width-tier.ts";
import { phoneRoute, type PhoneRoute } from "../workspace/phone-route.ts";

/** The URL names the foreground. A route above the workspace owns no part of the place it covers. */
export function backgroundRoute(path: string, address: PhoneRoute, committed: PhoneRoute | null): PhoneRoute {
  if (path === "/" || committed === null) return address;
  // Explicit workspace deep links still take precedence (#976).
  return address.terminal !== null || address.space !== null ? address : committed;
}

interface WorkspaceView {
  readonly route: PhoneRoute;
  readonly compact: boolean;
}

export const Background = createContext<WorkspaceView | null>(null);

/** Resizing an overlay must not replace the shell and detach the terminal behind it. */
export function useWorkspaceCompact(): boolean {
  const view = use(Background);
  const tier = useWidthTier();
  return view?.compact ?? tier === "compact";
}

export function useWorkspaceRoute(): PhoneRoute {
  const presented = use(Background);
  const search = useRouterState({ select: (state) => state.location.search });
  return presented?.route ?? phoneRoute(search);
}

/** Lives above the phone/desktop breakpoint and the route outlet. An abandoned render cannot change the source. */
export function usePresentation() {
  const { pathname, search } = useRouterState({ select: (state) => state.location });
  const compact = useWidthTier() === "compact";
  const committed = useRef<WorkspaceView | null>(null);
  const previous = committed.current;
  const address = useMemo(() => phoneRoute(search), [search]);
  const route = backgroundRoute(pathname, address, previous?.route ?? null);
  const workspaceCompact = pathname !== "/" && previous?.route === route ? previous.compact : compact;
  const workspace = useMemo(() => ({ route, compact: workspaceCompact }), [route, workspaceCompact]);
  useLayoutEffect(() => {
    committed.current = workspace;
  }, [workspace]);
  return { path: pathname, workspace };
}
