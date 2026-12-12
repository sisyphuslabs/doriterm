import { cn, Menu, MenuItem } from "@doriface/ui";
import { ChevronDown } from "lucide-react";
import { type KeyboardEvent, useRef, useState } from "react";
import type { FilesMachine } from "./files-machines.ts";

function MachineDot({ machine }: { readonly machine: FilesMachine }) {
  return (
    <span
      aria-hidden
      data-machine-dot={machine.connected ? "online" : machine.alarm ? "offline" : "connecting"}
      className={cn(
        "size-1.5 shrink-0 rounded-full",
        machine.connected ? "bg-online" : machine.alarm ? "bg-status-blocked" : "bg-status-unknown",
      )}
    />
  );
}

const RAIL_ROW = cn(
  "flex h-7 w-full min-w-0 items-center gap-1.5 rounded-md px-2 text-left text-xs outline-none coarse:min-h-11",
  "hover:bg-hover active:bg-selected",
  "focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-2 focus-visible:outline-ring",
);

export interface FilesMachineRailProps {
  readonly machines: readonly FilesMachine[];
  readonly currentOn: string | null;
  readonly onSelect: (on: string | null) => void;
}

/**
 * Multi-machine rail for Files at pane width >= 480px (#3421): 28px desktop rows, 12px labels, one Tab stop with
 * ArrowUp/ArrowDown focus movement and Enter to switch. Offline/reconnecting machines stay dimmed and selectable.
 */
export function FilesMachineRail({ machines, currentOn, onSelect }: FilesMachineRailProps) {
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const stop =
    machines.find((machine) => machine.id === focusedId) ??
    machines.find((machine) => machine.on === currentOn) ??
    machines[0];

  const moveFocus = (machine: FilesMachine | undefined) => {
    if (machine === undefined) return;
    setFocusedId(machine.id);
    listRef.current?.querySelector<HTMLElement>(`[data-machine-id="${CSS.escape(machine.id)}"]`)?.focus();
  };

  const onKeyDown = (event: KeyboardEvent, index: number, machine: FilesMachine) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      moveFocus(machines[index + 1]);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      moveFocus(machines[index - 1]);
    } else if (event.key === "Home") {
      event.preventDefault();
      moveFocus(machines[0]);
    } else if (event.key === "End") {
      event.preventDefault();
      moveFocus(machines.at(-1));
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onSelect(machine.on);
    }
  };

  return (
    <aside
      aria-label="Machines"
      data-slot="files-machine-rail"
      className="flex min-h-0 w-44 shrink-0 flex-col border-r border-border bg-sidebar"
    >
      <div
        ref={listRef}
        role="listbox"
        aria-label="Machines"
        className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto p-1.5"
      >
        {machines.map((machine, index) => {
          const selected = machine.on === currentOn;
          return (
            <button
              key={machine.id}
              type="button"
              role="option"
              data-machine-id={machine.id}
              aria-selected={selected}
              aria-label={`${machine.name}, ${machine.label}`}
              title={`${machine.name} · ${machine.label}`}
              tabIndex={machine === stop ? 0 : -1}
              onFocus={() => setFocusedId(machine.id)}
              onKeyDown={(event) => onKeyDown(event, index, machine)}
              onClick={() => {
                setFocusedId(machine.id);
                onSelect(machine.on);
              }}
              className={cn(
                RAIL_ROW,
                selected ? "bg-selected font-medium text-foreground" : "text-foreground",
                !machine.connected && (selected ? "text-foreground/75" : "text-muted-foreground"),
              )}
            >
              <MachineDot machine={machine} />
              <span className="min-w-0 flex-1 truncate">{machine.name}</span>
              <span
                className={cn(
                  "shrink-0 text-2xs font-normal",
                  machine.alarm ? "text-status-blocked-text" : "text-muted-foreground",
                )}
              >
                {machine.label}
              </span>
            </button>
          );
        })}
      </div>
    </aside>
  );
}

/** Named machine chip selector in the path bar when pane width < 480px (#3421). */
export function FilesMachineChip({ machines, currentOn, onSelect }: FilesMachineRailProps) {
  const active = machines.find((machine) => machine.on === currentOn) ?? machines[0];
  if (active === undefined) return null;
  return (
    <Menu
      align="start"
      trigger={
        <button
          type="button"
          data-slot="files-machine-chip"
          aria-label={`Machine: ${active.name}, ${active.label}`}
          title={`${active.name} · ${active.label}`}
          className={cn(
            "inline-flex h-7 max-w-28 shrink-0 items-center gap-1.5 rounded-md border border-border bg-raised px-2 text-xs font-medium outline-none",
            "hover:bg-hover active:bg-selected coarse:min-h-11 coarse:px-2.5",
            "focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-2 focus-visible:outline-ring",
            active.connected ? "text-foreground" : "text-muted-foreground",
          )}
        >
          <MachineDot machine={active} />
          <span className="min-w-0 truncate">{active.name}</span>
          <ChevronDown aria-hidden className="size-3 shrink-0 text-muted-foreground" />
        </button>
      }
    >
      {machines.map((machine) => (
        <MenuItem
          key={machine.id}
          aria-current={machine.on === currentOn ? "true" : undefined}
          icon={<MachineDot machine={machine} />}
          onClick={() => onSelect(machine.on)}
        >
          <span
            className={cn("flex items-center justify-between gap-2", !machine.connected && "text-muted-foreground")}
          >
            <span className="min-w-0 truncate">{machine.name}</span>
            <span
              className={cn("shrink-0 text-2xs", machine.alarm ? "text-status-blocked-text" : "text-muted-foreground")}
            >
              {machine.label}
            </span>
          </span>
        </MenuItem>
      ))}
    </Menu>
  );
}
