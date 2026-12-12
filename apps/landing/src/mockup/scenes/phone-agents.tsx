import { Plus, Search, Settings } from "lucide-react";
import { AgentCard, IconButton, type Agent, type AgentStatus } from "@doriface/ui";
import { PhoneAgentSection, PhoneFilterPills } from "../../../../web/src/workspace/phone-agent-sections.tsx";
import type { AgentGroup } from "../../../../web/src/workspace/sidebar-model.ts";
import { useSceneClock } from "../clock.ts";

const LOOP_MS = 11_000;
const ASKS_AT = 4_200;
const noop = () => undefined;

const GROUPS = [
  { key: "blocked", title: "Needs you", tone: "text-status-blocked-text" },
  { key: "done", title: "Done", tone: "text-status-done-text" },
  { key: "working", title: "Working", tone: "text-status-working-text" },
] as const;

function agentsAt(ms: number): readonly Agent[] {
  const asks = ms >= ASKS_AT;
  const migrate: AgentStatus = asks ? "blocked" : "working";
  return [
    {
      id: "p1",
      name: "deploy",
      kind: "claude-code",
      space: "website",
      machine: "studio",
      detail: "Approve the production deploy?",
      status: "blocked",
      age: "<1m",
    },
    {
      id: "p2",
      name: "migrate-db",
      kind: "codex",
      space: "api",
      machine: "build-box",
      detail: asks
        ? "Which index should I keep: (1) user_id, created_at or (2) user_id only?"
        : "Comparing the two index plans",
      status: migrate,
      age: asks ? "<1m" : "3m",
    },
    {
      id: "p3",
      name: "tests",
      kind: "claude-code",
      space: "website",
      detail: "All 128 tests passed",
      status: "done",
      age: "4m",
    },
    {
      id: "p4",
      name: "lead",
      kind: "omo",
      space: "infra",
      detail: "Reading the relay logs for the 14:02 reconnect",
      status: "working",
      age: "<1m",
    },
  ];
}

function groupsOf(agents: readonly Agent[]): readonly AgentGroup[] {
  return GROUPS.map((group) => {
    const rows = agents.filter((agent) => agent.status === group.key);
    return {
      key: group.key,
      title: group.title,
      tone: group.tone,
      compactBlocked: group.key === "blocked",
      agents: rows,
      count: rows.length,
      counted: new Set(rows.map((agent) => agent.id)),
    };
  }).filter((group) => group.count > 0);
}

/** The phone's Agents list: an agent that starts asking moves up into Needs you, and the counts follow. */
export function PhoneAgents() {
  const { ms } = useSceneClock(LOOP_MS);
  const groups = groupsOf(agentsAt(ms));
  return (
    <div
      data-density="coarse"
      data-insets="phone"
      className="relative flex h-full min-h-0 flex-col bg-background text-base"
    >
      <header className="box-content flex shrink-0 items-center gap-1 px-4 pt-[calc(var(--safe-top)+0.5rem)] pb-2">
        <h1 className="flex-1 text-[1.75rem] font-semibold text-foreground">Agents</h1>
        <IconButton label="New terminal" icon={<Plus />} size="md" />
        <IconButton label="Settings" icon={<Settings />} size="md" />
      </header>
      <div className="mx-4 mb-2 flex h-11 items-center gap-2 rounded-xl bg-surface px-3 text-muted-foreground">
        <Search aria-hidden className="size-4" />
        <span className="text-base">Jump to a terminal…</span>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-hidden pt-1">
        <PhoneFilterPills groups={groups} filter="all" onFilter={noop} />
        {groups.map((group) => (
          <PhoneAgentSection key={group.key} group={group}>
            {group.agents.map((agent) => (
              <AgentCard key={agent.id} agent={agent} compactBlocked={group.compactBlocked} />
            ))}
          </PhoneAgentSection>
        ))}
      </div>
      <span
        aria-hidden
        className="absolute bottom-2 left-1/2 h-1.5 w-32 -translate-x-1/2 rounded-full bg-foreground/80"
      />
    </div>
  );
}
