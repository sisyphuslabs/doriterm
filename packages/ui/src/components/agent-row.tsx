import { useRef, type ComponentProps, type ReactNode } from "react";
import { cn } from "../lib/cn.ts";
import { ROW_FEEL } from "../lib/row-feel.ts";
import { AgentMark } from "./agent-mark.tsx";
import { brandKindOf, OwnerlessMark, PinnedMark, TodoProgress, todoLabel } from "./agent-row-parts.tsx";
import {
  AGENT_TREE_DISCLOSURE_PX,
  AGENT_TREE_GUIDE_PX,
  AgentTreeGutter,
  guideCells,
  type AgentTreeGuide,
} from "./agent-tree-guides.tsx";
import { useRowFloors } from "./row-floors.ts";
import type { AvatarColor } from "./space-avatar.tsx";
import { STATUS_LABEL, StatusChip, StatusIndicator, type AgentStatus } from "./status.tsx";

export interface Agent {
  readonly id: string;
  readonly name: string;
  readonly status: AgentStatus;
  /** The tab name or the agent's title, after a middle dot. */
  readonly detail?: string;
  /** The space the agent's terminal is in: the phone card's last line, beside the machine. */
  readonly space?: string;
  /** The colour of that space's avatar, as the spaces list draws it: the phone card leads with that tile. */
  readonly spaceColor?: AvatarColor;
  /** Shown for agents on another machine. */
  readonly machine?: string;
  /** Pre-formatted age: "<1m", "4m", "2h". */
  readonly age?: string;
  readonly icon?: ReactNode;
  /** The key of the mark drawn for what the agent runs. */
  readonly kind?: string;
  readonly pinned?: boolean;
  /** How far the agent's own todo list has got, when it draws one: `done` of `total`. */
  readonly todo?: { readonly done: number; readonly total: number };
  /** How deep the row sits under the agent that started it; absent or 0 for a top-level row. */
  readonly depth?: number;
  /** One cell per level above the row, as the list it is drawn in shapes them. */
  readonly guides?: readonly AgentTreeGuide[];
  /** The rows of the agent's subtree in the list it is drawn in: what a folded row counts. */
  readonly descendants?: number;
  /** The most urgent of the agent and its live sub-agents, a sub-agent's done read as idle. */
  readonly urgency?: AgentStatus;
  /** The agent that started it ended or went away: it runs on with no owner until someone closes it. */
  readonly ownerless?: boolean;
}

export interface AgentRowProps extends Omit<ComponentProps<"button">, "onSelect" | "children" | "className"> {
  readonly agent: Agent;
  readonly selected?: boolean;
  /** Use the "!" mark instead of the "Needs you" chip when a section header already says it. */
  readonly compactBlocked?: boolean;
  readonly onSelect?: (id: string) => void;
  /** The sidebar is an icon rail: the status glyph alone, the name and state as its label and tooltip. */
  readonly rail?: boolean;
  /** Maximum number of indented guide levels to draw (3 on desktop, 2 on phone). */
  readonly depthCap?: number;
  /** Reserve the 18 px disclosure column for the fold control. */
  readonly disclosure?: boolean;
  /** Name of the immediate parent agent, announced visually hidden after the name. */
  readonly parentName?: string;
  /** A sub-agent with its own fold control: its guide leaves room around that control, the joint of its row. */
  readonly knot?: boolean;
  /** Its sub-agents are drawn under it: a guide runs down from its glyph to theirs. */
  readonly thread?: boolean;
  /**
   * The compact row a touch tablet's sidebar draws (the design photo, #3319): this short name in a chip, the agent's
   * name, and its age at the end ("now" under a minute); no detail. The state is spoken, and drawn by its group.
   */
  readonly chip?: string;
  readonly className?: string;
}

/**
 * One agent in the sidebar or the phone list: status glyph, name, detail, machine, age. The name is what a person
 * reads the row by, so it stays whole while the detail and the machine can still give way to their five characters;
 * past that, the detail gives way first, then the machine, then the name, each down to five characters and an ellipsis
 * (three for the machine, then the detail, when the row cannot hold every five; see useRowFloors), with its full text as
 * its title. The age keeps a fixed column so ages line up.
 */
export function AgentRow({
  agent,
  selected = false,
  compactBlocked = false,
  onSelect,
  rail = false,
  depthCap = 3,
  disclosure = false,
  parentName,
  knot = false,
  thread = false,
  chip,
  className,
  ref,
  ...props
}: AgentRowProps) {
  const quiet = agent.status === "idle" && !selected;
  const row = useRef<HTMLButtonElement | null>(null);
  const cells = guideCells(agent.guides, agent.depth, depthCap);
  const drawn = cells.length;
  // The age and tree indent are in the key too: wider ages or deeper indents leave less room for the parts.
  const shownAge = agent.age === "<1m" ? undefined : agent.age;
  const brandKind = brandKindOf(agent.kind);
  const todo = agent.todo === undefined ? undefined : `${agent.todo.done}/${agent.todo.total}`;
  useRowFloors(
    row,
    [
      agent.name,
      agent.detail,
      agent.machine,
      shownAge,
      brandKind,
      todo,
      agent.ownerless === true ? "ownerless" : "",
      drawn,
      disclosure ? "1" : "0",
      cells.join(""),
    ].join("\u0000"),
    { nameFirst: true },
  );
  if (chip !== undefined) {
    return (
      <button
        {...props}
        ref={ref}
        type="button"
        aria-current={selected ? "true" : undefined}
        onClick={() => onSelect?.(agent.id)}
        className={cn(
          "flex h-11 w-full min-w-0 items-center gap-3 rounded-lg px-2 text-left text-base outline-none",
          ROW_FEEL,
          "focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-2 focus-visible:outline-ring",
          selected ? "bg-selected" : "hover:bg-hover",
          className,
        )}
      >
        <span className="sr-only">{STATUS_LABEL[agent.status]}, </span>
        <span
          aria-hidden
          className="flex h-7 min-w-7 shrink-0 items-center justify-center rounded-md bg-selected px-1 font-mono text-2xs text-muted-foreground"
        >
          {chip}
        </span>
        <span title={agent.name} data-floor="name" className="min-w-0 flex-1 truncate text-foreground">
          {agent.name}
        </span>
        {parentName === undefined ? null : <span className="sr-only">, child session of {parentName}</span>}
        <time data-numeric className="shrink-0 text-sm text-muted-foreground">
          {agent.age === undefined || agent.age === "<1m" ? "now" : agent.age}
        </time>
      </button>
    );
  }
  if (rail) {
    const label = [
      agent.name,
      STATUS_LABEL[agent.status],
      ...(agent.todo === undefined ? [] : [todoLabel(agent.todo)]),
      ...(agent.ownerless === true ? ["ownerless"] : []),
    ].join(", ");
    return (
      <button
        {...props}
        ref={ref}
        type="button"
        aria-label={label}
        title={label}
        aria-current={selected ? "true" : undefined}
        onClick={() => onSelect?.(agent.id)}
        className={cn(
          "flex h-(--row) w-full items-center justify-center rounded-md outline-none",
          ROW_FEEL,
          "focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-2 focus-visible:outline-ring",
          selected ? "bg-selected" : "hover:bg-hover",
          className,
        )}
      >
        <StatusIndicator status={agent.status} decorative />
      </button>
    );
  }
  return (
    <button
      {...props}
      ref={(node) => {
        row.current = node;
        if (typeof ref === "function") return ref(node);
        if (ref !== null && ref !== undefined) ref.current = node;
        return undefined;
      }}
      type="button"
      aria-current={selected ? "true" : undefined}
      onClick={() => onSelect?.(agent.id)}
      className={cn(
      className={cn(
        "group relative flex h-(--row) w-full min-w-0 items-center gap-2.5 rounded-md px-2 text-left text-sm outline-none",
        ROW_FEEL,
        "focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-2 focus-visible:outline-ring",
        selected ? "bg-selected" : "hover:bg-hover",
        className,
      )}
        className,
      )}
    >
      <AgentTreeGutter cells={cells} disclosure={disclosure} knot={knot} className="-mr-1.5" />
      {thread ? (
        // From under the glyph (8 px of padding, the gutter less its 6 px pull, the 10 px gap, half the 16 px glyph) to
        // the row's foot, where the first sub-agent's guide picks it up.
        <span
          aria-hidden
          data-row-thread
          className="absolute -bottom-px w-px bg-dim"
          style={{
            top: "calc(50% + 10px)",
            left: 8 + (disclosure ? AGENT_TREE_DISCLOSURE_PX : 0) + AGENT_TREE_GUIDE_PX * drawn + 12 - 0.5,
          }}
        />
      ) : null}
      <span data-row-glyph className="flex size-4 shrink-0 items-center justify-center">
        {agent.status === "blocked" && !compactBlocked ? (
          <StatusIndicator status="blocked" decorative />
        ) : (
          <StatusIndicator status={agent.status} />
        )}
      </span>
      {agent.icon ??
        (brandKind !== undefined ? (
          // 14 px, held 2 px after the status glyph rather than the row's 10 px gap: the glyph draws inside its 16 px box, so
          // the two read as one cluster, and the mark costs the row's texts 16 px, which a narrow row with a long machine
          // name can give and still keep five characters of each (#2746).
          <AgentMark kind={brandKind} size={14} className="-ml-2 text-muted-foreground" />
        ) : null)}
      <span
        title={agent.name}
        data-floor="name"
        className={cn("min-w-0 max-w-[50%] truncate", quiet ? "text-muted-foreground" : "text-foreground")}
      >
        {agent.name}
      </span>
      {parentName === undefined ? null : <span className="sr-only">, child session of {parentName}</span>}
      {agent.detail === undefined ? null : (
        <>
          {/*
            A detail the row leaves out (data-floor-gone, row-floors.ts) takes its separator with it and draws nothing, but
            keeps its place as the part that grows from nothing (basis 0), so the name keeps the room and the age still ends
            on the row's edge.
          */}
          <span aria-hidden className="-mx-1.5 shrink-0 text-muted-foreground has-[+[data-floor-gone]]:hidden">
            ·
          </span>
          <span
            title={agent.detail}
            data-floor="detail"
            className="min-w-0 flex-auto shrink-3 truncate text-muted-foreground data-floor-gone:invisible data-floor-gone:basis-0"
          >
            {agent.detail}
          </span>
        </>
      )}
      {agent.detail === undefined ? <span className="flex-1" /> : null}
      {agent.machine === undefined ? null : (
        <span
          title={agent.machine}
          data-floor="machine"
          data-row-meta
          className="min-w-0 max-w-[35%] shrink-2 truncate text-2xs text-muted-foreground"
        >
          {agent.machine}
        </span>
      )}
      {agent.todo === undefined ? null : <TodoProgress todo={agent.todo} />}
      {agent.ownerless === true ? <OwnerlessMark /> : null}
      {agent.status === "blocked" && !compactBlocked ? <StatusChip status="blocked" glyph={false} /> : null}
      {agent.pinned === true ? <PinnedMark /> : null}
      {shownAge === undefined ? null : (
        <time data-numeric data-row-meta className="min-w-7 shrink-0 text-right text-xs text-muted-foreground">
          {shownAge}
        </time>
      )}
    </button>
  );
}
