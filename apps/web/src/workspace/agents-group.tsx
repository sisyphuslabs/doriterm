import type { Terminal } from "@doriface/protocol";
import { agentRowLead, cn, IconButton, Menu, MenuRadioGroup, MenuRadioItem, SidebarSection } from "@doriface/ui";
import { Clock, Layers } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AgentItem } from "./agent-item.tsx";
import { publishAgentOrder } from "./agent-order.ts";
import { ancestorsOf, hiddenUnder } from "./agent-tree.ts";
import { spaceOfAddress } from "./model.ts";
import { filterAgentGroups } from "./sidebar-filter.ts";
import { type AgentGroup, agentGroups, type AgentSort, foldAgentGroups } from "./sidebar-model.ts";
import {
  filteredGroups,
  IdleFold,
  PhoneAgentSection,
  type PhoneAgentFilter,
  PhoneFilterPills,
} from "./phone-agent-sections.tsx";
import { RAIL_GROUP_GAP } from "./sidebar-split.tsx";
import { useAgentSort, useFolded, useSpaceColors } from "./sidebar-prefs.ts";
import { useSpaceSelection } from "./space-selection.ts";
import { useSteadyAgents } from "./steady-agents.ts";
import { useTodoOf } from "./todo-progress.ts";
import { useAgentPlaces } from "./use-agent-places.ts";
import { useMachinesContext } from "./use-machines.ts";
import { useNow } from "./use-now.ts";
import { useShown } from "./use-shown.ts";

/** Idle agents up to this many are listed as they are; more fold behind "Show N idle terminals" (P1). */
const IDLE_SHOWN_UP_TO = 3;

export interface AgentsGroupProps {
  readonly terminals: readonly Terminal[];
  readonly active: string | null;
  readonly onOpen: (address: string) => void;
  readonly rail?: boolean;
  /** A touch tablet's sidebar: compact rows, by state, as the design photo draws them (#3319). */
  readonly compact?: boolean;
  /** False where the screen's own title already says "Agents" (the phone): the group is labelled, not headed. */
  readonly heading?: boolean;
  /** The sidebar filter's query; the selected agent stays listed whatever it is. */
  readonly query?: string;
}

function SortMenu({ size }: { readonly size?: "md" }) {
  const [sort, setSort] = useAgentSort();
  const trigger =
    size === undefined ? (
      <IconButton label="Sort agents" icon={<Clock />} className="-mr-1" />
    ) : (
      <IconButton label="Sort agents" icon={<Clock />} size={size} />
    );
  return (
    <Menu align="end" trigger={trigger}>
      <MenuRadioGroup
        label="Sort agents"
        value={sort}
        onValueChange={(next) => setSort(next === "space" ? "space" : "status")}
      >
        <MenuRadioItem value={"status" satisfies AgentSort} icon={<Clock />}>
          By status
        </MenuRadioItem>
        <MenuRadioItem value={"space" satisfies AgentSort} icon={<Layers />}>
          By space
        </MenuRadioItem>
      </MenuRadioGroup>
    </Menu>
  );
}

/**
 * The agents, first in the sidebar: Pinned, then Needs you, Done, Working, Idle and Offline with counts (or one group
 * per space), each its own list. On the rail the rows are glyphs and the group titles are left to their labels; on the
 * phone (no heading) each agent is a card (#3020).
 */
export function AgentsGroup({
  terminals: listed,
  active,
  onOpen,
  rail = false,
  heading = true,
  query = "",
  compact = false,
}: AgentsGroupProps) {
  const terminals = useShown(listed);
  const now = useNow();
  const [chosenSort] = useAgentSort();
  // The phone lists by state, which its filter pills name; the sidebar follows the chosen sort.
  const sort: AgentSort = heading && !compact ? chosenSort : "status";
  const todoOf = useTodoOf();
  // The phone's cards lead with their space's avatar, in the colour the spaces list gives it (#3020).
  const { spaces } = useSpaceSelection();
  const spaceColors = useSpaceColors(useMemo(() => spaces.map((space) => space.id), [spaces]));
  // A row's place follows its state, never its title, so it is read from the list as shaped.
  const places = useAgentPlaces(listed);
  // One element for the life of the list: a renamed row leaves the sort menu as drawn (#2607).
  const sortMenu = useMemo(() => <SortMenu />, []);
  const opener = useRef(onOpen);
  opener.current = onOpen;
  const open = useCallback((address: string) => opener.current(address), []);
  const built = useMemo(
    () =>
      agentGroups(terminals, now, sort, places).map((group) =>
        Object.assign({}, group, {
          agents: group.agents.map((agent) => {
            const todo = todoOf(agent.id);
            const space = heading ? undefined : spaceOfAddress(spaces, agent.id);
            const spaceColor = space === undefined ? undefined : spaceColors[space.id];
            return Object.assign(
              {},
              agent,
              todo === undefined ? {} : { todo },
              space === undefined || spaceColor === undefined ? {} : { space: space.name, spaceColor },
            );
          }),
        }),
      ),
    [terminals, now, sort, places, todoOf, heading, spaces, spaceColors],
  );
  const all = useSteadyAgents(built);
  const { terminalsLoaded, machinesListed, entries } = useMachinesContext();
  const addedMachines = useMemo(
    () => (machinesListed ? new Set(entries.filter((entry) => !entry.local).map((entry) => entry.name)) : null),
    [machinesListed, entries],
  );
  const listedAddresses = useMemo(
    () => new Set(listed.filter((terminal) => terminal.state === "live").map((terminal) => terminal.address)),
    [listed],
  );
  const fedAddresses = useMemo(() => new Set(listed.map((terminal) => terminal.address)), [listed]);
  const [folded, toggleFold] = useFolded(listedAddresses, fedAddresses, terminalsLoaded, addedMachines);
  const foldToggler = useRef(toggleFold);
  foldToggler.current = toggleFold;
  const onToggleFold = useCallback((address: string) => foldToggler.current(address), []);
  // A query shows a matching sub-agent with the agents above it, so nothing is folded away while one is typed.
  const narrowed = useMemo(() => filterAgentGroups(all, query, active), [all, query, active]);
  const queryBlank = narrowed === all;
  const foldedSet = useMemo(() => new Set(folded), [folded]);
  const groups = useMemo(
    () => (rail || !queryBlank ? narrowed : foldAgentGroups(narrowed, folded, active)),
    [rail, queryBlank, narrowed, folded, active],
  );
  useEffect(() => publishAgentOrder(groups.flatMap((group) => group.agents.map((agent) => agent.id))), [groups]);
  const tree = !rail && narrowed.some((group) => group.agents.some((agent) => (agent.descendants ?? 0) > 0));
  const depthCap = heading ? 3 : 2;
  const [filter, setFilter] = useState<PhoneAgentFilter>("all");
  const [idleOpen, setIdleOpen] = useState(false);
  const rowsOf = (group: AgentGroup, groupIndex: number) => {
    const unfoldedAgents = narrowed[groupIndex]?.agents ?? group.agents;
    const unfoldedIndexById = new Map(unfoldedAgents.map((agent, idx) => [agent.id, idx]));
    const nameById = new Map(group.agents.map((agent) => [agent.id, agent.name]));
    const activeIndex = active === null ? -1 : group.agents.findIndex((agent) => agent.id === active);
    const activeAncestors = new Set(activeIndex === -1 ? [] : ancestorsOf(group.agents, activeIndex));
    return group.agents.map((agent, index) => {
      const hasFold = !rail && queryBlank && (agent.descendants ?? 0) > 0;
      const unfoldedIndex = hasFold ? (unfoldedIndexById.get(agent.id) ?? -1) : -1;
      const hidden = unfoldedIndex === -1 ? undefined : hiddenUnder(unfoldedAgents, unfoldedIndex);
      const isFolded =
        hasFold && foldedSet.has(agent.id) && (group.agents[index + 1]?.depth ?? 0) <= (agent.depth ?? 0);
      const foldDisabled = hasFold && activeAncestors.has(agent.id);
      const parentId = ancestorsOf(group.agents, index)[0];
      const parentName = parentId === undefined ? undefined : nameById.get(parentId);
      const foldLead = hasFold ? agentRowLead(agent.depth ?? 0, depthCap) : 0;
      return (
        <AgentItem
          key={agent.id}
          agent={agent}
          selected={agent.id === active}
          compactBlocked={group.compactBlocked}
          onOpen={open}
          rail={rail}
          card={!heading}
          doubleClickRenames={heading}
          depthCap={depthCap}
          disclosure={tree}
          {...(parentName === undefined ? {} : { parentName })}
          folded={isFolded}
          foldDisabled={foldDisabled}
          foldCount={hidden?.count ?? 0}
          foldBlocked={hidden?.blocked ?? 0}
          foldUrgency={hidden?.urgency ?? "idle"}
          foldLead={foldLead}
          onToggleFold={onToggleFold}
          compact={compact}
        />
      );
    });
  };
  if (!heading) {
    // The phone (P1): filter pills over one card per state; under All the idle agents fold behind one button.
    const shown = filteredGroups(groups, filter);
    return (
      <section aria-label="Agents" className="flex flex-col gap-5 pt-1">
        {groups.length === 0 ? null : <PhoneFilterPills groups={groups} filter={filter} onFilter={setFilter} />}
        {queryBlank || shown.length > 0 ? null : (
          <p role="status" className="px-4 py-6 text-center text-base text-muted-foreground">
            No terminals match “{query.trim()}”
          </p>
        )}
        {shown.map((group) => {
          const at = groups.indexOf(group);
          // The fold keeps a crowd of idle agents below the news. With nothing else listed there is nothing to keep them
          // below, and a few rows take no more room than the button that would hide them.
          // A search never hides a match behind the fold.
          const onlyIdle = !queryBlank || shown.every((each) => each.key === "idle") || group.count <= IDLE_SHOWN_UP_TO;
          if (group.key === "idle" && filter === "all" && !idleOpen && !onlyIdle)
            return <IdleFold key="idle" count={group.count} open={false} onToggle={() => setIdleOpen(true)} />;
          return (
            <div key={group.key} className="flex flex-col gap-2">
              <PhoneAgentSection group={group}>{rowsOf(group, at)}</PhoneAgentSection>
              {group.key === "idle" && filter === "all" && !onlyIdle ? (
                <IdleFold count={group.count} open onToggle={() => setIdleOpen(false)} />
              ) : null}
            </div>
          );
        })}
      </section>
    );
  }
  const list = (
    <div className={cn("flex flex-col", rail ? RAIL_GROUP_GAP : "gap-4 pt-1")}>
      {groups.map((group, groupIndex) => (
        <SidebarSection
          key={group.key}
          title={group.title}
          count={group.count}
          {...(group.tone === undefined ? {} : { tone: group.tone })}
          {...(rail ? { className: "[&>header]:sr-only" } : {})}
        >
          {rowsOf(group, groupIndex)}
        </SidebarSection>
      ))}
    </div>
  );
  return (
    <SidebarSection title="Agents" {...(rail || compact ? { className: "[&>header]:sr-only" } : { action: sortMenu })}>
      {list}
    </SidebarSection>
  );
}
