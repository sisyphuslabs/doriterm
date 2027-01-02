import { useRef } from "react";
import { cn } from "../lib/cn.ts";
import { todoLabel } from "./agent-labels.ts";
import { brandKindOf } from "./agent-marks.ts";
import { OwnerlessMark, PinnedMark, TodoProgress } from "./agent-row-parts.tsx";
import type { AgentTreeGuide } from "./agent-tree-geometry.ts";
import { LEAD_LABEL, LeadBadge } from "./lead-badge.tsx";
import { useRowFloors } from "./row-floors.ts";
import { STATUS_LABEL } from "./agent-status.ts";
import { StatusChip } from "./status.tsx";
import type { Agent } from "./agent.ts";

export function compactRow(agent: Agent, chip: string, parentName: string | undefined) {
  return (
    <>
      <span className="sr-only">{STATUS_LABEL[agent.status]}, </span>
      <span
        aria-hidden
        className="flex h-7 min-w-7 shrink-0 items-center justify-center rounded-md bg-selected px-1 font-mono text-2xs text-muted-foreground"
      >
        {chip}
      </span>
      <span
        title={agent.name}
        data-floor="name"
        className={cn("min-w-0 truncate text-foreground", agent.lead !== true && "flex-1")}
      >
        {agent.name}
      </span>
      {agent.lead === true ? <LeadBadge className="mr-auto -ml-1" /> : null}
      {parentName === undefined ? null : <span className="sr-only">, child session of {parentName}</span>}
      <time data-numeric className="shrink-0 text-sm text-muted-foreground">
        {agent.age === undefined || agent.age === "<1m" ? "now" : agent.age}
      </time>
    </>
  );
}

export function railLabel(agent: Agent): string {
  return [
    agent.name,
    ...(agent.lead === true ? [LEAD_LABEL] : []),
    STATUS_LABEL[agent.status],
    ...(agent.todo === undefined ? [] : [todoLabel(agent.todo)]),
    ...(agent.ownerless === true ? ["ownerless"] : []),
  ].join(", ");
}

export function rowMetadata(agent: Agent, shownAge: string | undefined, compactBlocked: boolean) {
  return (
    <>
      {agent.detail === undefined ? (
        <span className="flex-1" />
      ) : (
        <>
          <span aria-hidden className="-mx-1.5 shrink-0 text-muted-foreground">
            ·
          </span>
          <span
            title={agent.detail}
            data-floor="detail"
            className="min-w-0 flex-auto shrink-3 truncate text-muted-foreground"
          >
            {agent.detail}
          </span>
        </>
      )}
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
    </>
  );
}

export function useAgentFloors(agent: Agent, cells: readonly AgentTreeGuide[], disclosure: boolean) {
  const row = useRef<HTMLButtonElement | null>(null);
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
      agent.lead === true ? "lead" : "",
      cells.length,
      disclosure ? "1" : "0",
      cells.join(""),
    ].join("\u0000"),
    { nameFirst: true },
  );
  return { row, shownAge, brandKind };
}
