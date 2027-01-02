import { type ComponentProps, Fragment, useRef } from "react";
import { cn } from "../lib/cn.ts";
import { AgentMark } from "./agent-mark.tsx";
import type { Agent } from "./agent.ts";
import { brandKindOf } from "./agent-marks.ts";
import { OwnerlessMark, PinnedMark, TodoProgress } from "./agent-row-parts.tsx";
import { guideCells } from "./agent-tree-geometry.ts";
import { PhoneTreeGutter } from "./agent-tree-guides.tsx";
import { LeadBadge } from "./lead-badge.tsx";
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
  /** Keep the bottom line clear of the child-sessions fold the row lays over the card's foot. */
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
 * - Line 1: the session name, across the whole width, since the name is what a person looks for (#3363); the lead's
 *   badge alone stands after it.
 * - Line 2 (when present): what it said last, up to two lines.
 * - Bottom line: its space and machine, each its own titled part with row floors, then its marks and age at the
 *   trailing edge, leaving room for the sub-agents fold on the same baseline when the row has sub-agents (#3359). The
 *   row measures the fold into `--foot-room`, so the line gives up only the width the fold takes.
 *
 * Idle and an unreachable machine's agent read in the muted ink. Sub-agents sit in a subtly recessed band beneath
 * their parent with a curved tree connector aligned under the parent tile, a smaller 28 px tile, and compact
 * subordinate typography (#3371). The glyph names the state for assistive tech, except Needs you, which the group
 * header (or the row's chip) already says once.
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
  const child = cells.length > 0;
  const unread = UNREAD.has(agent.status);
  return (
    <button
      {...props}
      type="button"
      data-agent-card
      data-agent-child={child ? "true" : undefined}
      data-status={agent.status}
      aria-current={selected ? "true" : undefined}
      onClick={() => onSelect?.(agent.id)}
      className={cn(
        "group flex w-full min-w-0 items-stretch text-left outline-none",
        "transition-colors duration-(--duration-micro) hover:bg-hover active:bg-selected",
        "focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-2 focus-visible:outline-ring",
        child && "bg-canvas/75",
        selected && "bg-selected",
        className,
      )}
    >
      <PhoneTreeGutter cells={cells} disclosure={disclosure} />
      <span
        data-card-body
        className={cn(
          "relative flex min-w-0 flex-1 items-start",
          child
            ? cn("gap-2.5 pt-2.5 pr-4 pl-0.5 coarse:pr-2", footRoom ? "pb-3" : "pb-2.5")
            : "gap-3 pt-3 pr-4 pb-3.5 pl-5 coarse:pr-2",
        )}
      >
        {unread && !child ? (
          <span data-card-unread aria-hidden className="absolute top-5 left-2 size-2 rounded-full bg-status-done" />
        ) : null}
        <AgentTile agent={agent} child={child} unread={unread} />
        <span data-card-lines className={cn("flex min-w-0 flex-1 flex-col", child ? "gap-0.5" : "gap-1")}>
          <CardHeading
            agent={agent}
            child={child}
            selected={selected}
            parentName={parentName}
            compactBlocked={compactBlocked}
          />
          <CardLocation agent={agent} child={child} footRoom={footRoom} />
        </span>
      </span>
    </button>
  );
}

interface CardPart {
  readonly agent: Agent;
  readonly child: boolean;
}

/** The glyph sits in the tile's corner. The extra 4 px of its box lies in the gap after it. */
function AgentTile({ agent, child, unread }: CardPart & { readonly unread: boolean }) {
  const brandKind = brandKindOf(agent.kind);
  return (
    <span className={cn("relative mt-0.5 shrink-0", child ? "-mr-0.5 size-8" : "-mr-1 size-10")}>
      {unread && child ? (
        <span
          data-card-unread
          aria-hidden
          className="absolute -top-0.5 -left-0.5 z-10 size-1.5 rounded-full bg-status-done ring-2 ring-canvas"
        />
      ) : null}
      <span
        data-card-tile
        className={cn(
          "flex items-center justify-center bg-selected text-muted-foreground",
          child ? "size-7 rounded-md" : "size-9 rounded-lg",
        )}
      >
        {brandKind !== undefined ? (
          <AgentMark kind={brandKind} size={child ? 14 : 18} />
        ) : (
          (agent.icon ?? (
            <span aria-hidden className={cn("font-mono font-semibold", child ? "text-[10px]" : "text-xs")}>
              {">_"}
            </span>
          ))
        )}
      </span>
      <span className={cn("absolute right-0 bottom-0 flex rounded-sm p-px", child ? "bg-canvas" : "bg-surface")}>
        <StatusIndicator status={agent.status} decorative={agent.status === "blocked"} />
      </span>
    </span>
  );
}

interface HeadingProps extends CardPart {
  readonly selected: boolean;
  readonly parentName: string | undefined;
  readonly compactBlocked: boolean;
}

function CardHeading({ agent, child, selected, parentName, compactBlocked }: HeadingProps) {
  const quiet = (agent.status === "idle" || agent.status === "unknown") && !selected;
  // With nothing said, the detail is the space's name, which the bottom where line already says.
  const said = agent.detail === agent.space ? undefined : agent.detail;
  return (
    <>
      <span className="flex min-w-0 items-baseline gap-2">
        <span
          title={agent.name}
          data-card-name
          className={cn(
            "min-w-0 truncate leading-snug",
            agent.lead !== true && "flex-1",
            child ? "text-sm font-medium" : "text-base font-semibold",
            quiet ? "text-muted-foreground" : "text-foreground",
          )}
        >
          {agent.name}
        </span>
        {agent.lead === true ? <LeadBadge className="mr-auto" /> : null}
        {parentName === undefined ? null : <span className="sr-only">, child session of {parentName}</span>}
        {agent.status === "blocked" && !compactBlocked ? <StatusChip status="blocked" glyph={false} /> : null}
      </span>
      {said === undefined ? null : (
        <span
          data-card-said
          title={said}
          className={cn(
            "line-clamp-2 leading-snug break-words",
            child ? "text-xs" : "text-sm",
            quiet ? "text-muted-foreground" : "text-foreground",
          )}
        >
          {said}
        </span>
      )}
    </>
  );
}

function hasMetadata(agent: Agent): boolean {
  return agent.todo !== undefined || agent.ownerless === true || agent.pinned === true || agent.age !== undefined;
}

function CardLocation({ agent, child, footRoom }: CardPart & { readonly footRoom: boolean }) {
  const age = agent.age === "<1m" ? "now" : agent.age;
  const where = [
    { text: agent.space, floor: "detail", shrink: "shrink-2" },
    { text: agent.machine, floor: "machine", shrink: "shrink-3" },
  ].flatMap(({ text, ...part }) => (text === undefined || text === "" ? [] : [{ text, ...part }]));
  const whereLine = useRef<HTMLSpanElement>(null);
  const hasMeta = hasMetadata(agent);
  // The marks and the age share the where line, so a change in what they show refits its floors too.
  const metaKey = [JSON.stringify(agent.todo ?? null), agent.ownerless === true, agent.pinned === true, age ?? ""];
  useRowFloors(whereLine, [...where.map((part) => part.text), ...metaKey].join("\n"));
  if (where.length === 0 && !hasMeta) return footRoom ? <span aria-hidden className="block h-5" /> : null;
  return (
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
            className={cn(
              "min-w-0 truncate leading-tight text-muted-foreground",
              child ? "text-[11px]" : "text-xs",
              part.shrink,
            )}
          >
            {part.text}
          </span>
        </Fragment>
      ))}
      {hasMeta ? <CardMetadata agent={agent} child={child} age={age} /> : null}
    </span>
  );
}

function CardMetadata({ agent, child, age }: CardPart & { readonly age: string | undefined }) {
  return (
    <span data-card-meta className="ml-auto flex shrink-0 items-center gap-1.5">
      {agent.todo === undefined ? null : <TodoProgress todo={agent.todo} />}
      {agent.ownerless === true ? <OwnerlessMark /> : null}
      {agent.pinned === true ? <PinnedMark /> : null}
      {age === undefined ? null : (
        <time
          data-numeric
          data-row-meta
          className={cn("shrink-0 text-muted-foreground", child ? "text-[11px]" : "text-xs")}
        >
          {age}
        </time>
      )}
    </span>
  );
}
