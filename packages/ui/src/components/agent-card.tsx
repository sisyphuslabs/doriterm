import type { ComponentProps } from "react";
import { cn } from "../lib/cn.ts";
import { AgentMark } from "./agent-mark.tsx";
import type { Agent } from "./agent-row.tsx";
import { brandKindOf, OwnerlessMark, PinnedMark, TodoProgress } from "./agent-row-parts.tsx";
import { AgentTreeGutter, guideCells } from "./agent-tree-guides.tsx";
import { SpaceAvatar } from "./space-avatar.tsx";
import { StatusChip, StatusIndicator } from "./status.tsx";

export interface AgentCardProps extends Omit<ComponentProps<"button">, "onSelect" | "children" | "className"> {
  readonly agent: Agent;
  readonly selected?: boolean;
  readonly onSelect?: (id: string) => void;
  /** Maximum number of indented guide levels to draw (2 on the phone). */
  readonly depthCap?: number;
  /** Reserve the 18 px disclosure column for the fold control. */
  readonly disclosure?: boolean;
  /** Name of the immediate parent agent, announced visually hidden after the name. */
  readonly parentName?: string;
  /** Keep the last line clear of the sub-agents fold the row lays over the card's foot. */
  readonly footRoom?: boolean;
  readonly className?: string;
}

/** Each state's card edge: Needs you says it a second time with its outline; the others keep the hairline. */
const EDGE = {
  blocked: "border-status-blocked ring-1 ring-inset ring-status-blocked",
  done: "border-border",
  working: "border-border",
  idle: "border-border",
  unknown: "border-border",
} as const;

/**
 * One agent on the phone's Agents screen, as the redesign's phone list draws it (#3020): a card per agent whose first
 * line is the state glyph, the name and the age, then what the agent said last, then its space and machine. Needs you
 * has the blocked outline and the "Needs you" chip in place of the glyph; Done its filled dot; Working the arc; Idle
 * and an unreachable machine's agent the ring, with the name in the muted ink. The ring takes the same 1 px border box
 * in every state, so a change of state never moves the list. Sub-agents keep the tree's gutter left of their card,
 * where the fold control is laid over it, as on the desktop row.
 */
export function AgentCard({
  agent,
  selected = false,
  onSelect,
  depthCap = 2,
  disclosure = false,
  parentName,
  footRoom = false,
  className,
  ...props
}: AgentCardProps) {
  const cells = guideCells(agent.guides, agent.depth, depthCap);
  const brandKind = brandKindOf(agent.kind);
  const age = agent.age === "<1m" ? undefined : agent.age;
  const blocked = agent.status === "blocked";
  const quiet = (agent.status === "idle" || agent.status === "unknown") && !selected;
  // With nothing said, the detail is the space's name, which the last line already says.
  const said = agent.detail === undefined || agent.detail === agent.space ? undefined : agent.detail;
  const where = [agent.space, agent.machine].filter((part): part is string => part !== undefined && part !== "");
  return (
    <button
      {...props}
      type="button"
      data-agent-card
      data-status={agent.status}
      aria-current={selected ? "true" : undefined}
      onClick={() => onSelect?.(agent.id)}
      // The row's actions sit over the card's right end, so the card, not the button, makes room for them.
      className={cn("group flex w-full min-w-0 items-stretch py-1 pl-2 text-left outline-none coarse:pr-0!", className)}
    >
      <AgentTreeGutter cells={cells} disclosure={disclosure} className="-my-1" />
      <span
        data-card-body
        className={cn(
          "flex min-w-0 flex-1 items-center gap-3 rounded-xl border bg-surface py-2.5 pr-10 pl-3",
          "transition-colors duration-(--duration-micro) group-hover:bg-hover",
          "group-focus-visible:outline-2 group-focus-visible:outline-solid group-focus-visible:-outline-offset-2 group-focus-visible:outline-ring",
          EDGE[agent.status],
          selected && "bg-selected",
        )}
      >
        {agent.space === undefined || agent.spaceColor === undefined ? null : (
          <SpaceAvatar name={agent.space} color={agent.spaceColor} className="size-8 rounded-lg text-sm" />
        )}
        <span data-card-lines className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex min-w-0 items-center gap-2">
            {blocked ? null : <StatusIndicator status={agent.status} />}
            {brandKind === undefined ? null : (
              <AgentMark kind={brandKind} size={14} className="-ml-1 shrink-0 text-muted-foreground" />
            )}
            <span
              title={agent.name}
              data-card-name
              className={cn(
                "min-w-0 truncate text-base font-semibold",
                quiet ? "text-muted-foreground" : "text-foreground",
              )}
            >
              {agent.name}
            </span>
            {parentName === undefined ? null : <span className="sr-only">, sub-agent of {parentName}</span>}
            {blocked ? <StatusChip status="blocked" glyph={false} /> : null}
            <span className="flex-1" />
            {agent.todo === undefined ? null : <TodoProgress todo={agent.todo} />}
            {agent.ownerless === true ? <OwnerlessMark /> : null}
            {agent.pinned === true ? <PinnedMark /> : null}
            {age === undefined ? null : (
              <time data-numeric data-row-meta className="shrink-0 text-xs text-muted-foreground">
                {age}
              </time>
            )}
          </span>
          {said === undefined ? null : (
            <span data-card-said title={said} className="min-w-0 truncate text-sm text-foreground/80">
              {said}
            </span>
          )}
          {where.length === 0 ? null : (
            // Each part keeps its own tooltip and gives way on its own, the machine first, as on the desktop row.
            <span
              data-card-where
              className={cn("flex min-w-0 items-center gap-1 text-xs text-muted-foreground", footRoom && "pr-28")}
            >
              {where.map((part, index) => (
                <span key={part} className={cn("flex min-w-0 items-center gap-1", index > 0 && "shrink-2")}>
                  {index > 0 ? <span aria-hidden>·</span> : null}
                  <span title={part} className="min-w-0 truncate">
                    {part}
                  </span>
                </span>
              ))}
            </span>
          )}
        </span>
      </span>
    </button>
  );
}
