import { TerminalPreview, type TerminalLine } from "@doriface/ui";
import { McpClients } from "../../../../web/src/settings/mcp-section.tsx";
import type { McpView } from "../../../../web/src/settings/mcp-view.ts";
import { linesUntil, typed, useSceneClock } from "../clock.ts";
import { NARROW } from "../narrow.ts";

const LOOP_MS = 15_000;
const PROMPT = "is the deploy on build-box still waiting on me?";
const CONNECTED_AT = 1_200;
const noop = () => undefined;

const call = (args: string): TerminalLine => [
  { text: "⏺ ", color: 2 },
  { text: "doriterm", bold: true },
  { text: ` (MCP)(args: ${args})`, dim: true },
];

const ANSWER: readonly (readonly [number, TerminalLine])[] = [
  [4_000, []],
  [4_200, call('["machine","ls"]')],
  [5_000, [{ text: "  ⎿  studio  this machine · build-box  connected", dim: true }]],
  [6_000, call('["ls"]')],
  [
    6_800,
    [
      { text: "  ⎿  build-box/t4  deploy  ", dim: true },
      { text: "blocked", color: 1 },
      { text: "  claude", dim: true },
    ],
  ],
  [
    7_000,
    [
      { text: "     build-box/t7  plan    ", dim: true },
      { text: "working", color: 3 },
      { text: "  codex", dim: true },
    ],
  ],
  [8_000, call('["read","build-box/t4"]')],
  [8_800, [{ text: "  ⎿  Allow command? git push origin release", dim: true }]],
  [9_800, []],
  [10_000, [{ text: "⏺ ", color: 7 }, { text: "Yes. deploy on build-box is waiting for you to allow" }]],
  [10_100, [{ text: "  `git push origin release`; tests and the build passed." }]],
];

function terminalAt(ms: number): readonly TerminalLine[] {
  return [
    [{ text: "~/laptop ", color: 4 }, { text: "$ claude" }],
    [],
    [{ text: "> ", color: 8 }, { text: typed(PROMPT, 1_600, ms, 40) }],
    ...linesUntil(ANSWER, ms),
  ];
}

/**
 * An assistant on another computer, connected over MCP, asks Doriterm which agent needs you: one tool, `doriterm`,
 * running hc verbs across the mesh. Beside it, this computer's Settings list it as a connected client.
 */
export function AgentsScene() {
  const { ms } = useSceneClock(LOOP_MS);
  const view: McpView = {
    kind: "on",
    clients: ms >= CONNECTED_AT ? [{ id: "7f3a9c2e", name: "Claude Code on laptop" }] : [],
  };
  return (
    <div className={`flex h-full min-h-0 gap-2 overflow-hidden bg-background p-2 ${NARROW ? "flex-col" : ""}`}>
      <section
        aria-label="Claude Code terminal"
        className="relative flex min-h-0 min-w-0 flex-[3] flex-col overflow-hidden rounded-lg border border-border bg-card"
      >
        <TerminalPreview lines={terminalAt(ms)} cursor label="Claude Code output" className="flex-1" />
      </section>
      <section
        aria-label="Settings, MCP"
        className={`flex min-w-0 flex-col gap-3 overflow-hidden rounded-lg border border-border bg-card p-5 ${NARROW ? "shrink-0" : "min-h-0 flex-[2]"}`}
      >
        <h2 className="text-lg font-semibold text-foreground">MCP</h2>
        <McpClients view={view} busy={false} note={null} onSwitch={noop} onConnect={noop} onDisconnect={noop} />
      </section>
    </div>
  );
}
