import type { BrowserEndpoint } from "@doriface/protocol/panels";
import { createContext, useContext, useEffect, useEffectEvent } from "react";
import type { DesktopBrowser } from "./browser-bridge.ts";

/** This page load in grant answers, so a grant another app (or this page before a reload) answered is told apart. */
export const APP_INSTANCE = crypto.randomUUID();

/**
 * Clears the pane's agent hold when the desktop app revokes its CDP grant internally (e.g. DevTools detached the
 * debugger, or the page closed itself). Provided around BrowserPane by pane-kinds.tsx.
 */
export const AgentGrantRevoked = createContext<(() => void) | null>(null);

export interface PaneGrant {
  readonly driver: string;
  readonly key: string;
  /** The app instance that answered it, or null while none has. */
  readonly answeredBy: string | null;
}

/**
 * Answers an agent's grant on this pane: once the pane's view is on the window, the desktop app opens the pane's CDP to
 * the agent's secret and the answer goes into the hold. The first app to answer keeps it. The grant ends (connections
 * closed, debugger detached) when the hold goes, its key changes, or the pane unmounts. When the desktop app revokes
 * the grant internally, `onRevoked` (or `AgentGrantRevoked`) clears the hold in `doriterm.ui`.
 */
export function useAgentGrant(
  browser: DesktopBrowser | null,
  id: string,
  grant: PaneGrant | null,
  placed: boolean,
  answer: (key: string, endpoint: BrowserEndpoint) => void,
  onRevoked?: () => void,
): void {
  const publish = useEffectEvent(answer);
  const contextRevoked = useContext(AgentGrantRevoked);
  const handleRevoked = useEffectEvent(() => {
    (onRevoked ?? contextRevoked)?.();
  });
  const key = grant !== null && (grant.answeredBy === null || grant.answeredBy === APP_INSTANCE) ? grant.key : null;

  useEffect(() => {
    if (key === null || !placed || browser?.grant === undefined) return;
    let live = true;
    const stopRevoked = browser.onRevoked?.((revokedId) => {
      if (!live || revokedId !== id) return;
      live = false;
      handleRevoked();
    });
    void browser
      .grant(id, key)
      .then(({ port }) => (live ? publish(key, { port, app: APP_INSTANCE }) : undefined))
      .catch((error: unknown) => {
        if (live) console.error(`browser pane ${id}: the agent's grant was not opened: ${String(error)}`);
      });
    return () => {
      live = false;
      stopRevoked?.();
      // End this request before its replacement starts. A late reply must never revoke a newer grant.
      void browser.revoke?.(id);
    };
  }, [browser, id, key, placed]);
}
