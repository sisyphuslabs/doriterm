import { type ComponentProps, Fragment, useRef } from "react";
import { cn } from "../lib/cn.ts";
import { AgentMark } from "./agent-mark.tsx";
import type { Agent } from "./agent-row.tsx";
import { brandKindOf, OwnerlessMark, PinnedMark, TodoProgress } from "./agent-row-parts.tsx";
import { AgentTreeGutter, guideCells } from "./agent-tree-guides.tsx";
import { useRowFloors } from "./row-floors.ts";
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
  /** Keep the bottom line clear of the sub-agents fold the row lays over the card's foot. */
  readonly footRoom?: boolean;
  /** The group header already says Needs you, so a blocked row draws no chip of its own (false in Pinned). */
  readonly compactBlocked?: boolean;
  readonly className?: string;
}

/** What has news for the person: a question waits, or a finished turn nobody has looked at yet. */
const UNREAD = new Set(["blocked", "done"]);

/**
 * One agent on the phone's Agents screen, a row of its state's card: an unread dot for news, the agent's mark on a
 * tile with its state glyph at the tile's corner, then its lines:
 * - Line 1: the session name alone, across the whole width, since the name is what a person looks for (#3363).
 * - Line 2 (when present): what it said last, up to two lines.
 * - Bottom line: its space and machine, each its own titled part with row floors, then its marks and age at the
 *   trailing edge, leaving room for the sub-agents fold on the same baseline when the row has sub-agents (#3359). The
 *   row measures the fold into `--foot-room`, so the line gives up only the width the fold takes.
 *
 * Idle and an unreachable machine's agent read in the muted ink. Sub-agents keep the tree's gutter indented inside
 * the card with tight padding into the child tile. The glyph names the state for assistive tech, except Needs you,
 * which the group header (or the row's chip) already says once.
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
  // With nothing said, the detail is the space's name, which the bottom where line already says.
  const said = agent.detail === undefined || agent.detail === agent.space ? undefined : agent.detail;
  const where = [
    { text: agent.space, floor: "detail", shrink: "shrink-2" },
    { text: agent.machine, floor: "machine", shrink: "shrink-3" },
  ].flatMap(({ text, ...part }) => (text === undefined || text === "" ? [] : [{ text, ...part }]));
  const whereLine = useRef<HTMLSpanElement>(null);
  const hasMeta = agent.todo !== undefined || agent.ownerless === true || agent.pinned === true || age !== undefined;
  // The marks and the age share the where line, so a change in what they show refits its floors too.
  const metaKey = [JSON.stringify(agent.todo ?? null), agent.ownerless === true, agent.pinned === true, age ?? ""];
  useRowFloors(whereLine, [...where.map((part) => part.text), ...metaKey].join("\n"));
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
      <AgentTreeGutter cells={cells} disclosure={disclosure} {...(cells.length > 0 ? { className: "pl-3" } : {})} />
      <span
        data-card-body
        className={cn(
          "relative flex min-w-0 flex-1 items-start gap-3 pt-3 pr-4 pb-3.5 coarse:pr-2",
          cells.length > 0 ? "pl-2.5" : "pl-5",
          "transition-colors duration-(--duration-micro) group-hover:bg-hover group-active:bg-selected",
          "group-focus-visible:outline-2 group-focus-visible:outline-solid group-focus-visible:-outline-offset-2 group-focus-visible:outline-ring",
          selected && "bg-selected",
        )}
      >
        {UNREAD.has(agent.status) ? (
          <span
            data-card-unread
            aria-hidden
            className={cn("absolute top-5 size-2 rounded-full bg-status-done", cells.length > 0 ? "left-0" : "left-2")}
          />
        ) : null}
        {/*
          The glyph sits on the tile's corner inside a box that holds both, so nothing spills; the box's extra 4 px lies in
          the gap after it, so the first line keeps the tile's 36 px width.
        */}
        <span className="relative mt-0.5 -mr-1 size-10 shrink-0">
          <span
            data-card-tile
            className="flex size-9 items-center justify-center rounded-lg bg-selected text-muted-foreground"
          >
            {brandKind !== undefined ? (
              <AgentMark kind={brandKind} size={18} />
            ) : (
              (agent.icon ?? (
                <span aria-hidden className="font-mono text-xs font-semibold">
                  {">_"}
                </span>
              ))
            )}
          </span>
          <span className="absolute right-0 bottom-0 flex rounded-sm bg-surface p-px">
            <StatusIndicator status={agent.status} decorative={agent.status === "blocked"} />
          </span>
        </span>
        <span data-card-lines className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="flex min-w-0 items-baseline gap-2">
            <span
              title={agent.name}
              data-card-name
              className={cn(
                "min-w-0 flex-1 truncate text-base leading-snug font-semibold",
                quiet ? "text-muted-foreground" : "text-foreground",
              )}
            >
              {agent.name}
            </span>
            {parentName === undefined ? null : <span className="sr-only">, sub-agent of {parentName}</span>}
            {agent.status === "blocked" && !compactBlocked ? <StatusChip status="blocked" glyph={false} /> : null}
          </span>
          {said === undefined ? null : (
            <span
              data-card-said
              title={said}
              className={cn(
                "line-clamp-2 text-sm leading-snug break-words",
                quiet ? "text-muted-foreground" : "text-foreground",
              )}
            >
              {said}
            </span>
          )}
          {where.length > 0 || hasMeta ? (
            <span
              ref={whereLine}
              data-card-location
              className={cn("flex min-w-0 items-center gap-1.5", footRoom && "pr-[var(--foot-room,7.5rem)]")}
            >
              {where.map((part, index) => (
                <Fragment key={part.floor}>
                  {index === 0 ? null : (
                    <span aria-hidden className="-mx-0.5 shrink-0 text-xs text-muted-foreground">
                      ·
                    </span>
                  )}
                  <span
                    data-card-where
                    data-floor={part.floor}
                    title={part.text}
                    className={cn("min-w-0 truncate text-xs leading-tight text-muted-foreground", part.shrink)}
                  >
                    {part.text}
                  </span>
                </Fragment>
              ))}
              {hasMeta ? (
                <span data-card-meta className="ml-auto flex shrink-0 items-center gap-1.5">
                  {agent.todo === undefined ? null : <TodoProgress todo={agent.todo} />}
                  {agent.ownerless === true ? <OwnerlessMark /> : null}
                  {agent.pinned === true ? <PinnedMark /> : null}
                  {age === undefined ? null : (
                    <time data-numeric data-row-meta className="shrink-0 text-xs text-muted-foreground">
                      {age}
                    </time>
                  )}
                </span>
              ) : null}
            </span>
          ) : footRoom ? (
            <span aria-hidden className="block h-4" />
          ) : null}
        </span>
      </span>
    </button>
  );
}
