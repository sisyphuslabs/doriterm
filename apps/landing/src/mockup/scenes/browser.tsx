import { TabBar, TerminalPreview, type TerminalLine } from "@doriface/ui";
import { BrowserBar } from "../../../../web/src/browser/browser-bar.tsx";
import { linesUntil, typed, useSceneClock } from "../clock.ts";
import { NARROW } from "../narrow.ts";
import { SampleSite } from "./sample-site.tsx";

const LOOP_MS = 12_000;
const COMMAND = "bun run dev";
const READY_AT = 1_900;
const OPENS_AT = 3_800;
const ADDRESS = "localhost:5173";
const noop = () => undefined;

const VITE: readonly (readonly [number, TerminalLine])[] = [
  [
    READY_AT,
    [
      { text: "  VITE v8.3.5  ", color: 2, bold: true },
      { text: "ready in 412 ms", dim: true },
    ],
  ],
  [READY_AT + 100, []],
  [
    READY_AT + 200,
    [
      { text: "  ➜  Local:   ", color: 2 },
      { text: `http://${ADDRESS}/`, color: 6, bold: true },
    ],
  ],
  [READY_AT + 300, [{ text: "  ➜  Network: use --host to expose", dim: true }]],
];

function terminalAt(ms: number): readonly TerminalLine[] {
  return [
    [{ text: "~/omo.dev ", color: 4 }, { text: "main", color: 5 }, { text: ` $ ${typed(COMMAND, 300, ms, 90)}` }],
    ...(ms >= READY_AT ? [[]] : []),
    ...linesUntil(VITE, ms),
  ];
}

/** A dev server's link, clicked in its terminal, opening the page in a browser pane beside it (desktop app). */
export function BrowserScene() {
  const { ms } = useSceneClock(LOOP_MS);
  const open = ms >= OPENS_AT;
  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden bg-background">
      <TabBar
        tabs={[{ id: "t1", title: open ? ADDRESS : "omo.dev", status: open ? "idle" : "working" }]}
        activeId="t1"
        newTabKeys={["⌘", "T"]}
      />
      <div className={NARROW ? "flex min-h-0 flex-1 flex-col gap-2 p-2" : "flex min-h-0 flex-1 gap-2 p-2"}>
        <section
          aria-label="omo.dev terminal"
          className="relative flex min-h-0 min-w-0 flex-[2] flex-col overflow-hidden rounded-lg border border-border bg-card"
        >
          <TerminalPreview lines={terminalAt(ms)} cursor label="dev server output" className="flex-1" />
        </section>
        {open ? (
          <section
            aria-label={`${ADDRESS} browser`}
            data-slot="browser"
            className="motion-arrive flex min-h-0 min-w-0 flex-[3] flex-col overflow-hidden rounded-lg border border-border bg-card [--arrive-from:translateX(16px)]"
          >
            <BrowserBar
              address={ADDRESS}
              via={null}
              live
              loading={false}
              canGoBack={false}
              canGoForward={false}
              onAddress={noop}
              onSubmit={(event) => event.preventDefault()}
              onCommand={noop}
              onClose={noop}
            />
            <div data-slot="browser-view" className="min-h-0 flex-1">
              <SampleSite />
            </div>
          </section>
        ) : null}
      </div>
    </div>
  );
}
