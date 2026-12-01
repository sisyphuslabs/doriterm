import { TabBar, TerminalPreview, type Agent, type AgentStatus, type TerminalLine } from "@doriface/ui";
import { linesUntil, useSceneClock } from "../clock.ts";
import { BOX_SPACES, CODEX_LINES, SPACES } from "../fixtures.ts";
import { NARROW } from "../narrow.ts";
import { Sidebar } from "./sidebar.tsx";

const LOOP_MS = 16_000;
const CLAUDE_DONE_AT = 5_200;
const CODEX_ASKS_AT = 9_400;

const CLAUDE_LINES: readonly TerminalLine[] = [
  [{ text: "~/web-client ", color: 4 }, { text: "main", color: 5 }, { text: " $ claude" }],
  [{ text: "⏺ ", color: 3 }, { text: "Update(src/pair/qr.tsx)" }],
  [{ text: "  ⎿  Added 6 lines, removed 2 lines", dim: true }],
  [{ text: "⏺ ", color: 3 }, { text: "Bash(bun test src/pair)" }],
  [{ text: "  ⎿  12 pass, 0 fail", color: 2 }],
  [],
  [{ text: "⏺ ", color: 2 }, { text: "The QR now scales with the sheet." }],
];

const CODEX_ASK: readonly TerminalLine[] = [
  [],
  [{ text: "Allow command?", bold: true }],
  [{ text: "  terraform apply -target=module.relay", color: 3 }],
  [{ text: "  ❯ 1. Yes", color: 6 }],
  [{ text: "    2. No, tell Codex what to do" }],
];

const OMO_WORK: readonly TerminalLine[] = [
  [{ text: "~/api-server ", color: 4 }, { text: "main", color: 5 }, { text: " $ omo" }],
  [{ text: "● ", color: 3 }, { text: "Reading src/relay/limits.ts" }],
  [{ text: "● ", color: 3 }, { text: "Planning: 3 steps, test first" }],
  [{ text: "  1. ", dim: true }, { text: "write the failing limit test" }],
  [{ text: "  2. ", dim: true }, { text: "cap open sessions per host" }],
  [{ text: "  3. ", dim: true }, { text: "run the relay suite" }],
];

const spread = (lines: readonly TerminalLine[], from: number, step: number) =>
  lines.map((line, index) => [from + index * step, line] as const);

function status(ms: number, changesAt: number, before: AgentStatus, after: AgentStatus): AgentStatus {
  return ms >= changesAt ? after : before;
}

function Pane({ title, lines }: { readonly title: string; readonly lines: readonly TerminalLine[] }) {
  return (
    <section
      aria-label={`${title} terminal`}
      className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-lg border border-border bg-card"
    >
      <TerminalPreview lines={lines} cursor label={`${title} output`} className="flex-1" />
    </section>
  );
}

/** Three agents on two machines in one window: Claude Code finishes, Codex asks, and the sidebar sorts them as they go. */
export function Workspace() {
  const { ms } = useSceneClock(LOOP_MS);
  const claude = status(ms, CLAUDE_DONE_AT, "working", "done");
  const codex = status(ms, CODEX_ASKS_AT, "working", "blocked");
  const agents: readonly Agent[] = [
    { id: "w1", name: "OmO", detail: "relay limits", status: "working", age: "<1m" },
    {
      id: "w2",
      name: "Claude Code",
      detail: claude === "done" ? "QR scales" : "web-client",
      status: claude,
      age: "now",
    },
    {
      id: "w3",
      name: "Codex",
      detail: codex === "blocked" ? "approve apply" : "terraform plan",
      status: codex,
      machine: "build-box",
      age: "now",
    },
    { id: "w4", name: "shell", detail: "release-notes", status: "idle", age: "1h" },
  ];
  return (
    <div className="flex h-full overflow-hidden bg-background">
      {NARROW ? null : (
        <Sidebar
          machines={[
            { name: "studio", local: true, spaces: SPACES },
            { name: "build-box", local: false, spaces: BOX_SPACES },
          ]}
          agents={agents}
          selectedSpace="api"
        />
      )}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <TabBar
          tabs={[
            { id: "t1", title: "OmO", status: "working" },
            { id: "t2", title: "Claude Code", status: claude },
            { id: "t3", title: "Codex", status: codex },
          ]}
          activeId="t1"
          newTabKeys={["⌘", "T"]}
        />
        <div
          className={
            NARROW ? "flex min-h-0 flex-1 flex-col gap-2 p-2" : "grid min-h-0 flex-1 grid-cols-2 grid-rows-2 gap-2 p-2"
          }
        >
          <div className={NARROW ? "hidden" : "row-span-2 flex min-h-0"}>
            <Pane title="OmO" lines={linesUntil(spread(OMO_WORK, 200, 700), ms)} />
          </div>
          <Pane title="Claude Code" lines={linesUntil(spread(CLAUDE_LINES, 400, 750), ms)} />
          <Pane
            title="Codex"
            lines={linesUntil(
              [...spread(CODEX_LINES.slice(0, 3), 300, 900), ...spread(CODEX_ASK, CODEX_ASKS_AT - 400, 120)],
              ms,
            )}
          />
        </div>
      </div>
    </div>
  );
}
