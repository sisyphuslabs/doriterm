import type { JsonObject } from "@doriface/protocol";
import { readHandover, withCut, type UiDoc } from "@doriface/protocol/panels";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { DesktopBrowser } from "./browser-bridge.ts";
import { giveBack, handOver, stripInView } from "./handed-turns.ts";
import { PageHandoverStrip, type HandedPhase } from "./page-handover-strip.tsx";
import { APP_INSTANCE } from "./use-agent-grant.ts";

/** Edits the pane's hold in its machine's `doriterm.ui`; settles once the write is saved or refused. */
export type EditHold = (edit: (ui: UiDoc, address: string) => JsonObject | null) => Promise<unknown>;

/** The site's scheme and host; null for a page without a web address. */
const siteOf = (address: string): string | null => {
  const page = URL.parse(address);
  return page !== null && /^https?:$/.test(page.protocol) ? page.origin : null;
};

/**
 * A page an agent gave to the person (#5510). The desktop app keeps the turn, cuts every agent off and loads the page
 * anew; the hold is then marked, which tells the agent that the person is asked. From here on only their press ends it,
 * whatever becomes of the hold or the pane (handed-row-place.tsx asks where this strip is not in view).
 */
export default function PageHandover({
  browser,
  id,
  given,
  asks,
  turn,
  address,
  editHold,
}: {
  readonly browser: DesktopBrowser;
  readonly id: string;
  /** The hand-over: as the hold carries it, then as the desktop app keeps it. */
  readonly given: JsonObject;
  /** The hold hands the page over, or the desktop app has the turn; again once a machine that was away is back. */
  readonly asks: boolean;
  /** The desktop app has the turn: false before it took it and once it is over. */
  readonly turn: boolean;
  /** The address the page is at now. */
  readonly address: string;
  readonly editHold: EditHold;
}) {
  const [phase, setPhase] = useState<HandedPhase>("loading");
  const [failed, setFailed] = useState(false);
  // The strip leaves by itself after the person's press in it, and then draws nothing.
  const [pressed, setPressed] = useState(false);
  const place = useRef<HTMLDivElement>(null);
  const handover = readHandover(given);
  const key = handover?.id ?? null;

  const load = async (): Promise<void> => {
    if (handover === null) return;
    // False when they gave it back already: its agent is told apart from this pane (workspace/use-late-returns.ts).
    if (!(await handOver(browser, { pane: id, ...handover }))) return;
    await editHold((ui, at) => withCut(ui, at, handover.id, APP_INSTANCE));
    setPhase((await browser.handedPage?.(id)) ?? "failed");
  };
  const start = (): void =>
    void load().catch((error: unknown) =>
      console.error(`browser pane ${id}: the page was not handed over: ${String(error)}`),
    );
  const begin = useEffectEvent(start);
  useEffect(() => {
    if (key !== null && asks) begin();
  }, [id, key, asks]);

  const drawn = handover !== null && (turn || pressed);
  useEffect(() => {
    if (!turn || place.current === null) return undefined;
    const seen = new IntersectionObserver(([entry]) => stripInView(id, (entry?.intersectionRatio ?? 0) > 0.95), {
      threshold: [0, 0.95, 1],
    });
    seen.observe(place.current);
    return () => {
      seen.disconnect();
      stripInView(id, false);
    };
  }, [id, turn]);

  if (!drawn) return null;
  const onGiveBack = async (): Promise<void> => {
    setFailed(false);
    setPressed(true);
    try {
      await giveBack(browser, { pane: id, ...handover });
    } catch {
      setPressed(false);
      setFailed(true);
    }
  };
  return (
    <div ref={place} className="shrink-0">
      <PageHandoverStrip
        by={handover.by}
        reason={handover.reason}
        site={siteOf(address)}
        phase={phase}
        failed={failed}
        onGiveBack={onGiveBack}
        onRetry={() => {
          setPhase("loading");
          start();
        }}
      />
    </div>
  );
}
