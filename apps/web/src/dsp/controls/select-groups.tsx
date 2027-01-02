import { cn } from "@doriface/ui";
import type { ReactNode } from "react";
import { Glyph, hasGlyph } from "../icons.tsx";
import { groupGlyphName, type SelectGroup } from "./select-options.ts";

interface GroupsProps {
  readonly groups: readonly SelectGroup[];
  readonly iconOf: (group: SelectGroup) => string | undefined;
  readonly maxHeight: string;
  /** Null for all options together. */
  readonly onTab: (tab: string | null) => void;
}

/** The groups of a select as tabs beside its options. */
export function SelectTabs({
  groups,
  iconOf,
  maxHeight,
  onTab,
  tab,
  allLabel,
  total,
  name,
  small,
}: GroupsProps & {
  readonly tab: string | null;
  readonly allLabel: string;
  readonly total: number;
  readonly name: string | undefined;
  readonly small: boolean;
}): ReactNode {
  return (
    <div
      role="tablist"
      aria-orientation="vertical"
      aria-label={name}
      className="sf-select-tabs flex w-44 shrink-0 flex-col gap-0.5 overflow-y-auto border-r border-border pr-1"
      style={{ maxHeight }}
    >
      {[
        { id: null, label: allLabel, count: total, icon: undefined },
        ...groups.map((group) => ({
          id: group.id,
          label: group.label,
          count: group.count,
          icon: iconOf(group),
        })),
      ].map((entry) => (
        <button
          key={entry.id ?? ""}
          type="button"
          role="tab"
          aria-selected={tab === entry.id}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => onTab(entry.id)}
          className={cn(
            "sf-select-tab flex min-w-0 items-center gap-2 rounded-md px-2 text-left",
            small ? "min-h-[26px] text-[12.5px]" : "min-h-[30px] text-[13px]",
            tab === entry.id ? "bg-muted font-medium" : "text-muted-foreground hover:bg-muted",
          )}
        >
          {entry.icon !== undefined && hasGlyph(entry.icon) ? <Glyph name={entry.icon} size={small ? 12 : 14} /> : null}
          <span className="min-w-0 flex-1 truncate">{entry.label}</span>
          <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">{entry.count}</span>
        </button>
      ))}
    </div>
  );
}

/** The groups of a select as a list of their own, on a screen too narrow for both. */
export function SelectGroupList({ groups, iconOf, maxHeight, onTab }: GroupsProps): ReactNode {
  return (
    <div className="sf-select-groups flex min-w-0 flex-col gap-0.5 overflow-y-auto" style={{ maxHeight }}>
      {groups.map((group) => {
        const icon = iconOf(group);
        return (
          <button
            key={group.id}
            type="button"
            aria-label={group.label}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => onTab(group.id)}
            className="sf-select-group flex min-h-11 min-w-0 items-center gap-3 rounded-md px-3 text-left text-[14px] hover:bg-muted"
          >
            <Glyph name={groupGlyphName(icon)} size={18} />
            <span className="min-w-0 flex-1 truncate">{group.label}</span>
            <span className="shrink-0 text-[12px] tabular-nums text-muted-foreground">{group.count}</span>
            <Glyph name="chev-r" size={14} className="shrink-0 text-muted-foreground" />
          </button>
        );
      })}
    </div>
  );
}

/** Back from one group's options to that list. */
export function BackToGroups({ label, onBack }: { readonly label: string; readonly onBack: () => void }): ReactNode {
  return (
    <button
      type="button"
      aria-label="Back to providers"
      onMouseDown={(event) => event.preventDefault()}
      onClick={onBack}
      className="sf-select-back mb-1 flex min-h-11 w-full min-w-0 items-center gap-2 rounded-md px-2 text-left text-[14px] font-medium hover:bg-muted"
    >
      <Glyph name="back" size={16} />
      <span className="min-w-0 flex-1 truncate">{label}</span>
    </button>
  );
}
