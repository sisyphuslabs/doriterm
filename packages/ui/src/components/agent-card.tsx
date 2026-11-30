import type { ComponentProps } from "react";
import { cn } from "../lib/cn.ts";
import { AgentMark } from "./agent-mark.tsx";
import type { Agent } from "./agent-row.tsx";
import { brandKindOf, OwnerlessMark, PinnedMark, TodoProgress } from "./agent-row-parts.tsx";
import { AgentTreeGutter, guideCells } from "./agent-tree-guides.tsx";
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
  /** The group header already says Needs you, so a blocked row draws no chip of its own (false in Pinned). */
  readonly compactBlocked?: boolean;
  readonly className?: string;
}

/** What has news for the person: a question waits, or a finished turn nobody has looked at yet. */
const UNREAD = new Set(["blocked", "done"]);

/**
 * One agent on the phone's Agents screen, a row of its state's card (phone redesign P1): an unread dot for news, the
 * agent's mark on a tile with its state glyph at the tile's corner, then two lines: the name with its space and machine
 * and its age, and under them what it said last, up to two lines. Idle and an unreachable machine's agent read in the
 * muted ink. Sub-agents keep the tree's gutter left of the row, where the fold control is laid over it.
 */
export function AgentCard({
  agent,
  selected = false,
  onSelect,
  depthCap = 2,
  disclosure = false,
  parentName,
  footRoom = false,
  compactBlocked = true,
  className,
  ...props
}: AgentCardProps) {
  const cells = guideCells(agent.guides, agent.depth, depthCap);
  const brandKind = brandKindOf(agent.kind);
  const age = agent.age === "<1m" ? "now" : agent.age;
  const quiet = (agent.status === "idle" || agent.status === "unknown") && !selected;
  // With nothing said, the detail is the space's name, which the first line already says.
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
      className={cn("group flex w-full min-w-0 items-stretch text-left outline-none", className)}
    >
      <AgentTreeGutter cells={cells} disclosure={disclosure} />
      <span
        data-card-body
        className={cn(
          "relative flex min-w-0 flex-1 items-start gap-3 py-3 pr-4 pl-5",
          "transition-colors duration-(--duration-micro) group-hover:bg-hover group-active:bg-selected",
          "group-focus-visible:outline-2 group-focus-visible:outline-solid group-focus-visible:-outline-offset-2 group-focus-visible:outline-ring",
          selected && "bg-selected",
        )}
      >
        {UNREAD.has(agent.status) ? (
          <span data-card-unread aria-hidden className="absolute top-5 left-2 size-2 rounded-full bg-status-done" />
        ) : null}
        <span
          data-card-tile
          aria-hidden={brandKind === undefined ? true : undefined}
          className="relative mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-lg bg-selected text-muted-foreground"
        >
          {brandKind !== undefined ? (
            <AgentMark kind={brandKind} size={18} />
          ) : (
            (agent.icon ?? <span className="font-mono text-xs font-semibold">{">_"}</span>)
          )}
          <span className="absolute -right-1 -bottom-1 flex rounded-sm bg-surface p-px">
            <StatusIndicator status={agent.status} />
          </span>
        </span>
        <span data-card-lines className={cn("flex min-w-0 flex-1 flex-col gap-0.5", footRoom && "pb-6")}>
          <span className="flex min-w-0 items-baseline gap-2">
            <span
              title={agent.name}
              data-card-name
              className={cn(
                "max-w-[60%] shrink-0 truncate text-base leading-snug font-semibold",
                quiet ? "text-muted-foreground" : "text-foreground",
              )}
            >
              {agent.name}
            </span>
            {parentName === undefined ? null : <span className="sr-only">, sub-agent of {parentName}</span>}
            {agent.status === "blocked" && !compactBlocked ? <StatusChip status="blocked" glyph={false} /> : null}
            {where.length === 0 ? null : (
              <span
                data-card-where
                title={where.join(" · ")}
                className="min-w-0 truncate text-xs text-muted-foreground"
              >
                {where.join(" · ")}
              </span>
            )}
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
            <span
              data-card-said
              title={said}
              className={cn("line-clamp-2 text-sm leading-snug", quiet ? "text-muted-foreground" : "text-foreground")}
            >
              {said}
            </span>
          )}
        </span>
      </span>
    </button>
  );
}
