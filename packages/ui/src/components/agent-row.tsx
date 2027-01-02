import type { ComponentProps } from "react";
import { cn } from "../lib/cn.ts";
import { ROW_FEEL } from "../lib/row-feel.ts";
import { AgentMark } from "./agent-mark.tsx";
import { AGENT_TREE_DISCLOSURE_PX, AGENT_TREE_GUIDE_PX, guideCells } from "./agent-tree-geometry.ts";
import { AgentTreeGutter } from "./agent-tree-guides.tsx";
import { LeadBadge, LeadInitial } from "./lead-badge.tsx";
import { StatusIndicator } from "./status.tsx";
import type { Agent } from "./agent.ts";
import { compactRow, railLabel, rowMetadata, useAgentFloors } from "./agent-row-text.tsx";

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
 * reads the row by, so it stays whole while the detail and the machine can still give way to five characters and an
 * ellipsis; a name that cannot be whole takes all the room they leave, and only a row too narrow for that cuts the
 * others further, as every row does (see useRowFloors). Each cut text keeps its full text as its title. The age keeps a
 * fixed column so ages line up.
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
  const cells = guideCells(agent.guides, agent.depth, depthCap);
  const { row, brandKind, shownAge } = useAgentFloors(agent, cells, disclosure);
  const selection = {
    "aria-current": selected ? "true" : undefined,
    onClick: () => onSelect?.(agent.id),
  } satisfies ComponentProps<"button">;
  const rowClass = (shape: string) =>
    cn(
      shape,
      ROW_FEEL,
      "focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-2 focus-visible:outline-ring",
      selected ? "bg-selected" : "hover:bg-hover",
      className,
    );
  if (chip !== undefined) {
    return (
      <button
        {...props}
        ref={ref}
        type="button"
        {...selection}
        className={rowClass(
          "flex h-11 w-full min-w-0 items-center gap-3 rounded-lg px-2 text-left text-base outline-none",
        )}
      >
        {compactRow(agent, chip, parentName)}
      </button>
    );
  }
  if (rail) {
    const label = railLabel(agent);
    return (
      <button
        {...props}
        ref={ref}
        type="button"
        aria-label={label}
        title={label}
        {...selection}
        className={rowClass("relative flex h-(--row) w-full items-center justify-center rounded-md outline-none")}
      >
        <StatusIndicator status={agent.status} decorative />
        {agent.lead === true ? <LeadInitial /> : null}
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
      {...selection}
      className={rowClass(
        "group relative flex h-(--row) w-full min-w-0 items-center gap-2.5 rounded-md px-2 text-left text-sm outline-none",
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
            left: 8 + (disclosure ? AGENT_TREE_DISCLOSURE_PX : 0) + AGENT_TREE_GUIDE_PX * cells.length + 12 - 0.5,
          }}
        />
      ) : null}
      <span data-row-glyph className="flex size-4 shrink-0 items-center justify-center">
        <StatusIndicator status={agent.status} decorative={agent.status === "blocked" && !compactBlocked} />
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
      {agent.lead === true ? <LeadBadge className="-ml-1" /> : null}
      {parentName === undefined ? null : <span className="sr-only">, child session of {parentName}</span>}
      {rowMetadata(agent, shownAge, compactBlocked)}
    </button>
  );
}
