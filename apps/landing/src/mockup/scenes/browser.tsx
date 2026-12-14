import { Badge, Button, TabBar, TerminalPreview, type TerminalLine } from "@doriface/ui";
import { BrowserBar } from "../../../../web/src/browser/browser-bar.tsx";
import { linesUntil, typed, useSceneClock } from "../clock.ts";
import { NARROW } from "../narrow.ts";
import { SampleSite } from "./sample-site.tsx";

const LOOP_MS = 14_000;
const ASK = "open omo.dev beside this and show me the docs";
const ASKED_AT = 300;
const PER_CHAR = 55;
const CALLS_AT = ASKED_AT + ASK.length * PER_CHAR + 500;
const OPENS_AT = CALLS_AT + 900;
const POINTS_AT = OPENS_AT + 1_600;
const CLICKS_AT = POINTS_AT + 900;
const SCROLLS_AT = CLICKS_AT + 700;
const SCROLL_PX = 220;
const SCROLL_MS = 1_200;
const HOME = "omo.dev";
const DOCS = "omo.dev/docs";
const noop = () => undefined;

const STEPS: readonly (readonly [number, TerminalLine])[] = [
  [CALLS_AT, []],
  [
    CALLS_AT,
    [{ text: "● ", color: 3 }, { text: "dt.browser.open", bold: true }, { text: `("https://${HOME}", { beside })` }],
  ],
  [OPENS_AT + 300, [{ text: "  opened beside this terminal", dim: true }]],
  [CLICKS_AT, [{ text: "● ", color: 3 }, { text: "Clicked " }, { text: "Docs", bold: true }]],
  [SCROLLS_AT + SCROLL_MS, [{ text: "● ", color: 3 }, { text: "Scrolled to " }, { text: "Install", bold: true }]],
];

function terminalAt(ms: number): readonly TerminalLine[] {
  return [
    [{ text: "~/api-server ", color: 4 }, { text: "main", color: 5 }, { text: " $ omo" }],
    [{ text: "› ", color: 6 }, { text: typed(ASK, ASKED_AT, ms, PER_CHAR) }],
    ...linesUntil(STEPS, ms),
  ];
}

/** How far the agent has scrolled the page, eased over SCROLL_MS. */
function scrollAt(ms: number): number {
  const t = Math.min(1, Math.max(0, (ms - SCROLLS_AT) / SCROLL_MS));
  return Math.round(SCROLL_PX * (1 - (1 - t) ** 3));
}

/**
 * An agent asked to show a page opens it in a browser pane beside its terminal (`dt.browser.open`), then clicks and
 * scrolls it, with the pane's header saying who drives it (desktop app).
 */
export function BrowserScene() {
  const { ms } = useSceneClock(LOOP_MS);
  const open = ms >= OPENS_AT;
  const onDocs = ms >= CLICKS_AT;
  const address = onDocs ? DOCS : HOME;
  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden bg-background">
      <TabBar
        tabs={[{ id: "t1", title: "OmO", status: open && ms < SCROLLS_AT + SCROLL_MS ? "working" : "idle" }]}
        activeId="t1"
        newTabKeys={["⌘", "T"]}
      />
      <div className={NARROW ? "flex min-h-0 flex-1 flex-col gap-2 p-2" : "flex min-h-0 flex-1 gap-2 p-2"}>
        <section
          aria-label="OmO terminal"
          className="relative flex min-h-0 min-w-0 flex-[2] flex-col overflow-hidden rounded-lg border border-border bg-card"
        >
          <TerminalPreview lines={terminalAt(ms)} cursor label="OmO output" className="flex-1" />
        </section>
        {open ? (
          <section
            aria-label={`${address} browser`}
            data-slot="browser"
            data-agent="driving"
            className="motion-arrive flex min-h-0 min-w-0 flex-[3] flex-col overflow-hidden rounded-lg border border-status-working bg-card [--arrive-from:translateX(16px)]"
          >
            <header className="flex h-7 shrink-0 items-center gap-1.5 border-b border-border bg-raised pr-0.5 pl-2.5 text-xs text-foreground">
              <span role="status" data-slot="pane-driver" className="flex min-w-0 items-center gap-1.5">
                <Badge tone="working">Agent</Badge>
                <span className="min-w-0 truncate">OmO is driving this pane</span>
                <Button size="sm" variant="ghost" className="h-6 px-1.5 text-xs" onClick={noop}>
                  Take back
                </Button>
              </span>
            </header>
            <BrowserBar
              address={address}
              via={null}
              live
              loading={false}
              canGoBack={onDocs}
              canGoForward={false}
              onAddress={noop}
              onSubmit={(event) => event.preventDefault()}
              onCommand={noop}
            />
            <div data-slot="browser-view" className="min-h-0 flex-1">
              <SampleSite scrollY={scrollAt(ms)} pointing={ms >= POINTS_AT && ms < SCROLLS_AT ? "Docs" : null} />
            </div>
          </section>
        ) : null}
      </div>
    </div>
  );
}
