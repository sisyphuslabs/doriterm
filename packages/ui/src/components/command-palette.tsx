import { Search } from "lucide-react";
import { useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { cn } from "../lib/cn.ts";
import { Button } from "./button.tsx";
import { fieldLabelClass } from "./control-styles.ts";
import { Kbd } from "./kbd.tsx";
import { LeadBadge } from "./lead-badge.tsx";
import { overlaySurface } from "./overlay.ts";
import { matches } from "./palette-match.ts";
import { agentCount, shownStatus, statusCounts, withStatus } from "./palette-status.ts";
import { SegmentedControl } from "./segmented-control.tsx";
import { STATUS_LABEL } from "./agent-status.ts";
import { StatusIndicator, type AgentStatus } from "./status.tsx";

const ALL = "all";

export interface Command {
  readonly id: string;
  readonly label: string;
  readonly group: string;
  readonly icon?: ReactNode;
  readonly keys?: readonly string[];
  /** Right-aligned secondary context, e.g. the machine. */
  readonly hint?: ReactNode;
  /** An agent's state, shown as its glyph and word after the hint. */
  readonly status?: AgentStatus;
  /** An agent that leads the others: marked beside its label, and found by that word. */
  readonly lead?: boolean;
  /** Listed but not runnable right now, as its disabled toolbar button; the hint says why. */
  readonly disabled?: boolean;
  /**
   * Where the row lives: the line under the list says it while the row is highlighted. A long directory is clipped at
   * its start, so its deepest folder stays in view on a phone, where the title tooltip cannot be reached (#1475).
   */
  readonly where?: { readonly place: string; readonly directory: string };
}

export interface CommandPaletteProps {
  readonly commands: readonly Command[];
  readonly placeholder?: string;
  readonly defaultQuery?: string;
  readonly onRun?: (id: string) => void;
  /** Closes the palette; touch layouts show it as a Cancel button instead of the esc hint. */
  readonly onCancel?: () => void;
  readonly className?: string;
  /**
   * Groups whose rows never take the first highlight while another runnable row is listed: Enter after typing a
   * command's name runs that command, not a file whose path happens to contain the same word. They stay one arrow away.
   */
  readonly quietGroups?: readonly string[];
}

/**
 * Type to filter, arrows to move, Enter to run, Escape (handled by the host dialog) to close.
 * The list is a listbox owned by the input through aria-activedescendant.
 */
export function CommandPalette({
  commands,
  placeholder = "Type a command or agent",
  defaultQuery = "",
  quietGroups,
  onRun,
  onCancel,
  className,
}: CommandPaletteProps) {
  const [query, setQuery] = useState(defaultQuery);
  const [active, setActive] = useState(-1);
  const [chosen, setChosen] = useState<AgentStatus | null>(null);
  const listId = useId();
  const inputId = useId();
  const input = useRef<HTMLInputElement>(null);
  const counts = useMemo(() => statusCounts(commands), [commands]);
  const status = shownStatus(counts, chosen);
  // A chosen state that is no longer shown (it emptied, or more urgent states pushed it out of the two shown) has fallen
  // back to All: forget it, so a later agent in that state does not bring it back.
  if (chosen !== null && status === null) setChosen(null);
  const visible = useMemo(
    () => withStatus(commands, status).filter((command) => matches(command, query)),
    [commands, query, status],
  );
  const groups = useMemo(() => [...new Set(visible.map((command) => command.group))], [visible]);
  // Until the person moves, the highlight sits on the row Enter should run: one named exactly what was typed, else the
  // first runnable row outside the quiet groups, else the first runnable row; a listed-but-unavailable row leads only
  // when nothing else is there.
  const firstRunnable = useMemo(() => {
    const typed = query.trim().toLowerCase();
    const quiet = new Set(quietGroups);
    let first: number | undefined;
    let loud: number | undefined;
    for (const [index, command] of visible.entries()) {
      if (command.disabled === true) continue;
      if (command.label.toLowerCase() === typed) return index;
      first ??= index;
      if (loud === undefined && !quiet.has(command.group)) loud = index;
    }
    return loud ?? first ?? 0;
  }, [query, quietGroups, visible]);
  const at = active < 0 ? firstRunnable : Math.min(active, visible.length - 1);
  const current = visible[at];

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActive((index) => ((index < 0 ? firstRunnable : index) + step + visible.length) % Math.max(visible.length, 1));
    } else if (event.key === "Enter" && current !== undefined) {
      // The palette consumes its Enter: running a row can close it and move focus to a button,
      // which would otherwise take the same key press and act on it (reopening the palette).
      event.preventDefault();
      if (current.disabled !== true) onRun?.(current.id);
    }
  };

  return (
    <div className={cn(overlaySurface, "flex w-[min(40rem,100%)] flex-col overflow-hidden", className)}>
      <div className="flex flex-wrap items-center gap-x-2.5 border-b border-border px-3">
        <label id={`${inputId}-label`} htmlFor={inputId} className={cn("basis-full pt-2", fieldLabelClass)}>
          Command
        </label>
        <Search aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <input
          ref={input}
          id={inputId}
          role="combobox"
          aria-expanded
          aria-controls={listId}
          aria-activedescendant={current === undefined ? undefined : `${listId}-${current.id}`}
          aria-labelledby={`${inputId}-label`}
          value={query}
          placeholder={placeholder}
          onChange={(event) => {
            setQuery(event.target.value);
            setActive(-1);
          }}
          onKeyDown={onKeyDown}
          className="-mx-1.5 h-12 min-w-0 flex-1 rounded-md bg-transparent px-1.5 text-lg text-foreground outline-none placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-solid focus-visible:outline-ring"
        />
        <Kbd keys={["esc"]} />
        {onCancel === undefined ? null : (
          <Button variant="ghost" size="sm" onClick={onCancel} className="-mr-2 hidden coarse:inline-flex">
            Cancel
          </Button>
        )}
      </div>
      {counts.length === 0 ? null : (
        <div className="border-b border-border px-3 py-2">
          <SegmentedControl<AgentStatus | typeof ALL>
            label="Show agents"
            compact
            onPointerPick={() => input.current?.focus()}
            value={status ?? ALL}
            onValueChange={(value) => {
              setChosen(value === ALL ? null : value);
              setActive(-1);
            }}
            options={[
              { value: ALL, label: `All ${agentCount(commands)}` },
              ...counts.map(({ status: each, count }) => ({ value: each, label: `${STATUS_LABEL[each]} ${count}` })),
            ]}
          />
        </div>
      )}
      <div
        id={listId}
        role="listbox"
        aria-label="Results"
        data-slot="palette-list"
        className="max-h-[min(24rem,60dvh)] overflow-y-auto p-1.5"
      >
        {visible.length === 0 ? (
          <p className="px-3 py-6 text-center text-prose text-muted-foreground">Nothing matches "{query}".</p>
        ) : (
          groups.map((group) => (
            <div key={group} role="group" aria-label={group} className="pb-4 coarse:pb-9">
              <p className="px-2 pt-2 pb-1 text-xs font-medium text-muted-foreground">{group}</p>
              {visible
                .filter((command) => command.group === group)
                .map((command) => {
                  const selected = command.id === current?.id;
                  return (
                    <div
                      key={command.id}
                      id={`${listId}-${command.id}`}
                      role="option"
                      aria-selected={selected}
                      aria-disabled={command.disabled}
                      aria-describedby={selected && command.where !== undefined ? `${listId}-where` : undefined}
                      onPointerMove={() => setActive(visible.indexOf(command))}
                      onClick={() => {
                        if (command.disabled !== true) onRun?.(command.id);
                      }}
                      className={cn(
                        "flex h-(--row) cursor-default items-center gap-2.5 rounded-md px-2 text-base text-foreground [&>svg:not([data-slot=spinner])]:size-4 [&>svg]:shrink-0 [&>svg]:text-muted-foreground",
                        selected && "bg-selected",
                        command.disabled === true && "text-muted-foreground",
                      )}
                    >
                      {command.icon}
                      <span title={command.label} className={cn("min-w-0 truncate", command.lead !== true && "flex-1")}>
                        {command.label}
                      </span>
                      {command.lead === true ? <LeadBadge className="mr-auto" /> : null}
                      {command.hint === undefined ? null : (
                        <span
                          {...(typeof command.hint === "string" ? { title: command.hint } : {})}
                          className="min-w-0 max-w-[40%] truncate text-sm text-muted-foreground"
                        >
                          {command.hint}
                        </span>
                      )}
                      {command.status === undefined ? null : (
                        <span className="flex shrink-0 items-center gap-1.5 text-sm text-foreground">
                          <StatusIndicator status={command.status} decorative className="size-3" />
                          {STATUS_LABEL[command.status]}
                        </span>
                      )}
                      {command.keys === undefined ? null : <Kbd keys={command.keys} />}
                    </div>
                  );
                })}
            </div>
          ))
        )}
      </div>
      {current?.where === undefined ? null : (
        <p
          id={`${listId}-where`}
          title={`${current.where.place} \u00b7 ${current.where.directory}`}
          data-slot="palette-where"
          className="flex gap-1.5 border-t border-border px-3 py-1.5 font-mono text-xs whitespace-nowrap text-muted-foreground"
        >
          {/* Each clipped part carries its own title, so its ellipsis can be read out in full. */}
          <span title={current.where.place} className="max-w-1/2 truncate">
            {current.where.place}
          </span>
          <span>{"\u00b7"}</span>
          {/* Right to left, the overflow and its ellipsis go to the start; the path itself still reads left to right. */}
          <span dir="rtl" title={current.where.directory} className="min-w-0 flex-1 truncate text-left">
            <bdi dir="ltr">{current.where.directory}</bdi>
          </span>
        </p>
      )}
    </div>
  );
}
