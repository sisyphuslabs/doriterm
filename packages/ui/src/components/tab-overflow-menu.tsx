import { Check, ChevronDown } from "lucide-react";
import { cn } from "../lib/cn.ts";
import { IconButton } from "./icon-button.tsx";
import { LeadBadge } from "./lead-badge.tsx";
import { Menu } from "./menu.tsx";
import { MenuItem } from "./menu-item.tsx";
import { StatusIndicator } from "./status.tsx";
import type { WorkspaceTab } from "./workspace-tab.ts";
import { stripTabId } from "./workspace-tab.ts";

/** Overflow menu listing every tab with its status glyph and active mark. */
export function TabOverflowMenu({
  tabs,
  activeId,
  onSelect,
}: {
  readonly tabs: readonly WorkspaceTab[];
  readonly activeId: string;
  readonly onSelect: ((id: string) => void) | undefined;
}) {
  return (
    <Menu align="end" trigger={<IconButton label="All tabs" icon={<ChevronDown />} />}>
      {tabs.map((tab) => {
        const active = stripTabId(tab) === activeId;
        return (
          <MenuItem
            key={stripTabId(tab)}
            aria-current={active ? "true" : undefined}
            {...(tab.status === undefined
              ? {}
              : {
                  icon: (
                    <StatusIndicator
                      status={tab.status}
                      {...(tab.status === "working" ? { className: "[&_svg]:text-status-working" } : {})}
                    />
                  ),
                })}
            onClick={() => onSelect?.(tab.id)}
          >
            <span className="flex min-w-0 items-center gap-2">
              <span className={cn("min-w-0 truncate", tab.lead !== true && "flex-1")}>{tab.title}</span>
              {tab.lead === true ? <LeadBadge className="mr-auto" /> : null}
              {active ? (
                <span className="shrink-0 [&_svg]:text-foreground">
                  <Check aria-hidden />
                </span>
              ) : null}
            </span>
          </MenuItem>
        );
      })}
    </Menu>
  );
}
