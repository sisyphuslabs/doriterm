import { cn } from "@doriface/ui";
import { FolderOpen, GitBranch, MonitorSmartphone, SquareTerminal } from "lucide-react";
import type { ReactNode } from "react";

export type SpaceTab = "terminals" | "files" | "changes" | "devices";

const ITEM = cn(
  "flex min-h-(--control) min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-md text-xs text-muted-foreground",
  "outline-none hover:text-foreground active:bg-selected [&_svg:not([data-slot=spinner])]:size-5",
  "focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-2 focus-visible:outline-ring",
  "aria-[current=page]:font-semibold aria-[current=page]:text-foreground",
);

const TABS: readonly { readonly tab: SpaceTab; readonly label: string; readonly icon: ReactNode }[] = [
  { tab: "terminals", label: "Terminals", icon: <SquareTerminal /> },
  { tab: "files", label: "Files", icon: <FolderOpen /> },
  { tab: "changes", label: "Changes", icon: <GitBranch /> },
  { tab: "devices", label: "Devices", icon: <MonitorSmartphone /> },
];

/**
 * Inside a space on a phone, the inspector becomes this bottom bar: Terminals (the space's tabs), Files, Changes and
 * Devices, all four always there (design screens 9 and 10). The lists' own bar (Agents, Spaces, Devices) is the level above
 * it: a screen shows one bar or the other, never both.
 */
export function SpaceTabBar({
  current,
  onTab,
  needsYou,
}: {
  readonly current: SpaceTab;
  readonly onTab: (tab: SpaceTab) => void;
  /** How many agents need the person: a dot on Terminals, and its name says how many. */
  readonly needsYou: number;
}) {
  return (
    <nav
      aria-label="This space"
      className="flex shrink-0 items-stretch gap-1 border-t border-border bg-chrome px-2 pt-1 pb-[max(0.25rem,var(--safe-bottom))]"
    >
      {TABS.map(({ tab, label, icon }) => (
        <button
          key={tab}
          type="button"
          className={ITEM}
          aria-current={tab === current ? "page" : undefined}
          aria-label={
            tab === "terminals" && needsYou > 0 ? `Terminals, ${needsYou} need${needsYou === 1 ? "s" : ""} you` : label
          }
          onClick={() => onTab(tab)}
        >
          <span aria-hidden className="relative flex h-6 w-10 items-end justify-center">
            {icon}
            {tab === "terminals" && needsYou > 0 ? (
              <span data-tab-needs-you className="absolute top-0 right-1.5 size-2 rounded-full bg-status-blocked" />
            ) : null}
          </span>
          {label}
        </button>
      ))}
    </nav>
  );
}
