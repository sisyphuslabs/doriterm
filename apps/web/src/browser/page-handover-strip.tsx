import { Button } from "@doriface/ui";
import type { ReactNode } from "react";
import { type GiveBack, HandoverFrame, Request, Stack, Title } from "./page-handover-frame.tsx";

/** How the new load of a handed page went: `blank` when it had no web address to load. */
export type HandedPhase = "loading" | "ready" | "failed" | "blank";

export interface PageHandoverStripProps extends GiveBack {
  /** The agent that gave the page, by its terminal's address (`t7`). */
  readonly by: string;
  /** What it asks, in its own words. */
  readonly reason: string;
  /** The scheme and host of the page, such as `https://github.com`; null while it has no web address. */
  readonly site: string | null;
  readonly phase: HandedPhase;
  readonly onRetry: () => void;
}

/** What the person reads under the agent's request, by how the page loaded; `kept` while giving it back did not work. */
const helpOf = (onRetry: () => void): Readonly<Record<HandedPhase | "kept", ReactNode>> => ({
  loading: null,
  ready: "The page started anew; the agent sees it only after Give back, as you leave it, signed in.",
  failed: (
    <>
      The page could not be loaded.
      <Button size="sm" variant="ghost" className="-my-1 ml-1 h-6 px-1.5 text-xs" onClick={onRetry}>
        Try again
      </Button>
    </>
  ),
  blank: "The page had no address to load anew. Type one in the address bar.",
  kept: "The page could not be given back. Check the connection and try again.",
});

/**
 * The strip between the address bar and a page an agent handed to the person (#5510, DESIGN.md 5 b3): what the agent
 * asks, what it can see meanwhile, and Give back. It keeps one height in every phase, since the page under it is a
 * native view that follows its box, and draws nothing once it has left.
 */
export function PageHandoverStrip({ by, reason, site, phase, failed, onGiveBack, onRetry }: PageHandoverStripProps) {
  const asks = phase !== "loading";
  return (
    <HandoverFrame
      data-slot="page-handover"
      by={by}
      asks={asks}
      failed={failed}
      onGiveBack={onGiveBack}
      words={(back) => (
        <Stack
          shown={back ? "back" : asks ? "asks" : "loading"}
          texts={{
            loading: (
              <>
                <Title>The page is being loaded anew for you</Title>
                No agent can see it now. There is nothing to do yet.
              </>
            ),
            asks: (
              <>
                <p className="text-prose">
                  <Request by={by} reason={reason} />
                </p>
                {/* Wraps, never cut: the end of a host says whose it is. */}
                <p data-slot="page-handover-site" className="break-all text-foreground/80">
                  {site ?? "No web address yet"}
                </p>
                <Stack shown={failed ? "kept" : phase} texts={helpOf(onRetry)} />
              </>
            ),
            back: (
              <>
                <Title>Agent “{by}” has the page again</Title>
                It goes on where it stopped.
              </>
            ),
          }}
        />
      )}
    />
  );
}
