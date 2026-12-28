import type { BrowserEndpoint } from "@doriface/protocol/panels";
import { useEffect, useEffectEvent } from "react";
import type { DesktopBrowser } from "./browser-bridge.ts";

/** This page load in grant answers, so a grant another app (or this page before a reload) answered is told apart. */
export const APP_INSTANCE = crypto.randomUUID();

export interface PaneGrant {
  readonly driver: string;
  readonly key: string;
  /** The app instance that answered it, or null while none has. */
  readonly answeredBy: string | null;
  /** The app told it that the person has a page (#5510). */
  readonly waits?: true;
}

/**
 * Answers an agent's grant on this pane: once the pane's view is on the window, the desktop app opens the pane's CDP to
 * the agent's secret and the answer goes into the hold. The first app to answer keeps it. The grant ends (connections
 * closed, debugger detached) when the hold goes, its key changes, or the pane unmounts.
 */
export function useAgentGrant(
  browser: DesktopBrowser | null,
  id: string,
  grant: PaneGrant | null,
  placed: boolean,
  answer: (key: string, endpoint: BrowserEndpoint) => void,
): void {
  const publish = useEffectEvent(answer);
  const key = grant !== null && (grant.answeredBy === null || grant.answeredBy === APP_INSTANCE) ? grant.key : null;

  useEffect(() => {
    if (key === null || !placed || browser?.grant === undefined) return;
    let live = true;
    void browser
      .grant(id, key)
      .then(({ port }) => (live ? publish(key, { port, app: APP_INSTANCE }) : undefined))
      .catch((error: unknown) => {
        if (live) console.error(`browser pane ${id}: the agent's grant was not opened: ${String(error)}`);
      });
    return () => {
      live = false;
      // End this request before its replacement starts. A late reply must never revoke a newer grant.
      void browser.revoke?.(id);
    };
  }, [browser, id, key, placed]);
}
