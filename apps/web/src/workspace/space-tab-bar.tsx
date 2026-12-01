import { cn } from "@doriface/ui";
import { FolderOpen, GitBranch, MonitorSmartphone, SquareTerminal } from "lucide-react";
import type { ReactNode } from "react";

export type SpaceTab = "terminals" | "files" | "changes" | "devices";

const ITEM = cn(
  "flex min-h-(--control) min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-md text-xs text-muted-foreground",
  "outline-none hover:text-foreground active:bg-selected [&_svg]:size-5",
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
}: {
  readonly current: SpaceTab;
  readonly onTab: (tab: SpaceTab) => void;
}) {
  return (
    <nav
      aria-label="Space sections"
      className="flex shrink-0 items-stretch gap-1 border-t border-border bg-chrome px-2 pt-1 pb-[max(0.25rem,var(--safe-bottom))]"
    >
      {TABS.map(({ tab, label, icon }) => (
        <button
          key={tab}
          type="button"
          className={ITEM}
          aria-current={tab === current ? "page" : undefined}
          onClick={() => onTab(tab)}
        >
          <span aria-hidden className="flex h-6 w-10 items-end justify-center">
            {icon}
          </span>
          {label}
        </button>
      ))}
    </nav>
  );
}
