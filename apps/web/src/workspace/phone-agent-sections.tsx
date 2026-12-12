import { cn, StatusIndicator, type AgentStatus } from "@doriface/ui";
import { ChevronDown } from "lucide-react";
import type { ReactNode } from "react";
import type { AgentGroup } from "./sidebar-model.ts";

/** What the phone's Agents screen lists: everything, or one state's agents (phone redesign P1). */
export type PhoneAgentFilter = "all" | "blocked" | "working" | "done";

const PILLS: readonly { readonly value: PhoneAgentFilter; readonly label: string }[] = [
  { value: "all", label: "All" },
  { value: "blocked", label: "Needs you" },
  { value: "working", label: "Working" },
  { value: "done", label: "Done" },
];

const STATUS_OF: Readonly<Record<string, AgentStatus>> = {
  blocked: "blocked",
  done: "done",
  working: "working",
  idle: "idle",
  offline: "unknown",
};

/** The groups a filter keeps: All folds Idle behind its own button; a state shows its group alone. */
export const filteredGroups = (groups: readonly AgentGroup[], filter: PhoneAgentFilter): readonly AgentGroup[] =>
  filter === "all" ? groups : groups.filter((group) => group.key === filter);

/** The filter pills: All, then each attention state with its count; a state with no agents is not offered. */
export function PhoneFilterPills(props: {
  readonly groups: readonly AgentGroup[];
  readonly filter: PhoneAgentFilter;
  readonly onFilter: (next: PhoneAgentFilter) => void;
}) {
  const countOf = (value: PhoneAgentFilter): number => props.groups.find((group) => group.key === value)?.count ?? 0;
  return (
    <div role="radiogroup" aria-label="Show agents" data-agent-filter className="flex gap-1.5 overflow-x-auto px-3">
      {PILLS.filter((pill) => pill.value === "all" || pill.value === props.filter || countOf(pill.value) > 0).map(
        (pill) => {
          const on = props.filter === pill.value;
          const count = pill.value === "all" ? undefined : countOf(pill.value);
          // The pill draws 32 px tall as the mockup does; its button is the 44x44 touch target around it (#3078).
          return (
            <button
              key={pill.value}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => props.onFilter(pill.value)}
              className="group flex h-11 min-w-11 shrink-0 items-center justify-center outline-none"
            >
              <span
                className={cn(
                  "flex h-8 w-full items-center justify-center gap-1 rounded-full px-2.5 text-sm font-medium",
                  "group-focus-visible:outline-2 group-focus-visible:outline-solid group-focus-visible:outline-ring",
                  on ? "bg-foreground text-background" : "bg-selected text-foreground group-hover:bg-hover",
                )}
              >
                {pill.value === "blocked" ? <StatusIndicator status="blocked" decorative /> : null}
                {pill.label}
                {count === undefined ? null : <span data-numeric>{count}</span>}
              </span>
            </button>
          );
        },
      )}
    </div>
  );
}

/** One state's agents on the phone: its glyph, title and count over one card holding its rows. */
export function PhoneAgentSection(props: { readonly group: AgentGroup; readonly children: ReactNode }) {
  const { group } = props;
  const status = STATUS_OF[group.key];
  return (
    <section aria-label={group.title} className="flex flex-col gap-2">
      <header className="flex items-center gap-2 px-4 text-sm font-medium">
        {status === undefined ? null : <StatusIndicator status={status} decorative />}
        <h2 className={cn("min-w-0 flex-1 truncate text-muted-foreground", group.tone)}>{group.title}</h2>
        <span data-numeric className="text-muted-foreground">
          {group.count}
        </span>
      </header>
      {/* The card is the list (roving.ts): its rows are its direct children, one Tab stop, actions on ArrowRight. */}
      <section
        data-agent-group-card
        // No clip: a row's More keeps its 44 px touch area past the card's edge; the end rows round their own wash.
        // Full-width dividers separate top-level peers only; consecutive sub-agents use an inset divider on the body
        // so nothing slices across the vertical tree stem (#3371).
        className={cn(
          "mx-2 flex flex-col rounded-xl border border-border bg-surface",
          "[&>*]:rounded-none",
          "[&>*+*:not(:has([data-agent-child]))]:border-t [&>*+*:not(:has([data-agent-child]))]:border-border",
          "[&>*:has([data-agent-child])+*:has([data-agent-child])_[data-card-body]]:border-t [&>*:has([data-agent-child])+*:has([data-agent-child])_[data-card-body]]:border-border/50",
          "[&>:first-child_[data-agent-card]]:rounded-t-xl [&>:last-child_[data-agent-card]]:rounded-b-xl",
        )}
      >
        {props.children}
      </section>
    </section>
  );
}

/** The idle agents folded under All: one button that says how many, and opens them in place. */
export function IdleFold(props: { readonly count: number; readonly open: boolean; readonly onToggle: () => void }) {
  const noun = props.count === 1 ? "terminal" : "terminals";
  return (
    <button
      type="button"
      aria-expanded={props.open}
      data-idle-fold
      onClick={props.onToggle}
      className={cn(
        "mx-2 flex h-11 items-center justify-center gap-1.5 rounded-xl text-sm text-muted-foreground outline-none",
        "hover:bg-hover focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring",
      )}
    >
      {props.open ? `Hide ${props.count} idle ${noun}` : `Show ${props.count} idle ${noun}`}
      <ChevronDown aria-hidden className={cn("size-4", props.open && "rotate-180")} />
    </button>
  );
}
