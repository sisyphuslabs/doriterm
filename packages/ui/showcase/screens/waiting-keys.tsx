import { type TerminalLine, WaitingKeysCard, type WaitingKeysCardProps } from "../../src/index.ts";
import { BoardFrame, StateSection, TerminalCrop } from "./frames.tsx";
import { MobileTerminal } from "./mobile.tsx";
import { Sidebar, WorkspaceBody } from "./shell.tsx";

const DEPLOY_LINES: readonly TerminalLine[] = [
  [{ text: "~/api-server ", color: 4 }, { text: "main", color: 5 }, { text: " $ bun run deploy --env production" }],
  [{ text: "✓ ", color: 2 }, { text: "build    passed" }],
  [{ text: "✓ ", color: 2 }, { text: "tests    passed  128/128" }],
  [{ text: "Continue? [Y/n] " }],
];

const KEYS: WaitingKeysCardProps["keys"] = [
  { key: "esc", label: "Esc", name: "Escape" },
  { key: "up", label: "↑", name: "Arrow up" },
  { key: "down", label: "↓", name: "Arrow down" },
];

type State = Pick<WaitingKeysCardProps, "prompt" | "part" | "pressed" | "failed">;

const STATES: readonly { readonly label: string; readonly state: State }[] = [
  {
    label: "Waiting: the agent's own prompt line",
    state: { prompt: "Continue? [Y/n]", pressed: undefined, failed: false },
  },
  { label: "Waiting: no line reads as a prompt", state: { prompt: undefined, pressed: undefined, failed: false } },
  {
    label: "The agent drew only part of its question",
    state: { prompt: undefined, part: true, pressed: undefined, failed: false },
  },
  {
    label: "Esc pressed, until the agent draws again",
    state: { prompt: "Continue? [Y/n]", pressed: "esc", failed: false },
  },
  {
    label: "The latest press did not reach the terminal",
    state: { prompt: "Continue? [Y/n]", pressed: undefined, failed: true },
  },
];

const card = (state: State) => (
  <div className="flex flex-col items-center px-2 pb-2">
    <WaitingKeysCard keys={KEYS} onPress={() => undefined} className="w-full max-w-2xl" {...state} />
  </div>
);

/** #1527, #3269: the answer card for an agent with no dialog to draw, under the output on every layout. */
export function WaitingKeysScreen() {
  const [first] = STATES;
  const waiting = first?.state ?? { prompt: undefined, pressed: undefined, failed: false };
  return (
    <main className="min-h-dvh bg-background">
      <div data-density="coarse" className="h-[844px] md:hidden">
        <MobileTerminal lines={DEPLOY_LINES} dock={card(waiting)} />
      </div>
      <div data-density="coarse" className="md:hidden">
        {STATES.slice(1).map((entry) => (
          <StateSection key={entry.label} label={entry.label}>
            <TerminalCrop lines={DEPLOY_LINES} dock={card(entry.state)} className="h-[22rem]" />
          </StateSection>
        ))}
      </div>
      <div className="hidden h-[900px] md:flex">
        <Sidebar />
        <WorkspaceBody claudeLines={DEPLOY_LINES} claude={{ dock: card(waiting) }} />
      </div>
      <div className="hidden grid-cols-2 gap-6 border-t border-border p-8 md:grid">
        {STATES.map((entry) => (
          <BoardFrame key={entry.label} label={entry.label}>
            <TerminalCrop lines={DEPLOY_LINES} dock={card(entry.state)} className="h-[22rem]" />
          </BoardFrame>
        ))}
      </div>
    </main>
  );
}
