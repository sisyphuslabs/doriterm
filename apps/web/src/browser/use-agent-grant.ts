import type { BrowserEndpoint } from "@doriface/protocol/panels";
import { useEffect, useRef } from "react";
import type { DesktopBrowser } from "./browser-bridge.ts";

/** This page load in grant answers, so a grant another app (or this page before a reload) answered is told apart. */
export const APP_INSTANCE = crypto.randomUUID();

export interface PaneGrant {
  readonly driver: string;
  readonly key: string;
  /** The app instance that answered it, or null while none has. */
  readonly answeredBy: string | null;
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
  const granted = useRef<string | null>(null);
  const key = grant?.key ?? null;
  const unanswered = grant !== null && grant.answeredBy === null;
  useEffect(() => {
    if (granted.current !== null && granted.current !== key) {
      granted.current = null;
      void browser?.revoke?.(id);
    }
    if (key === null || !unanswered || !placed || browser?.grant === undefined) return;
    let live = true;
    const open = async (opener: NonNullable<DesktopBrowser["grant"]>): Promise<void> => {
      try {
        const { port } = await opener(id, key);
        granted.current = key;
        if (live) answer(key, { port, app: APP_INSTANCE });
      } catch (error) {
        console.error(`browser pane ${id}: the agent's grant was not opened: ${String(error)}`);
      }
    };
    void open(browser.grant);
    return () => {
      live = false;
    };
  }, [answer, browser, id, key, placed, unanswered]);
  useEffect(
    () => () => {
      if (granted.current !== null) void browser?.revoke?.(id);
      granted.current = null;
    },
    [browser, id],
  );
}
