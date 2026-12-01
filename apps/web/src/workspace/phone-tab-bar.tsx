import { Badge, buttonVariants, cn } from "@doriface/ui";
import { Link } from "@tanstack/react-router";
import { FolderOpen, GitBranch, MonitorSmartphone, Settings, SquareTerminal } from "lucide-react";
import type { ReactNode } from "react";
import { usePendingUpdate } from "../update/update-store.ts";
import { agentStatus } from "./attention.ts";
import type { Session } from "./model.ts";
import { isTerminalsSection, type PhoneSection } from "./phone-route.ts";

const ITEM = cn(
  "flex min-h-(--control) min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-md text-xs text-muted-foreground",
  "outline-none hover:text-foreground active:bg-selected [&_svg:not([data-slot=spinner])]:size-5",
  "focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-2 focus-visible:outline-ring",
  "aria-[current=page]:font-semibold aria-[current=page]:text-foreground",
);

function TabFace({
  icon,
  label,
  mark,
}: {
  readonly icon: ReactNode;
  readonly label: string;
  readonly mark?: ReactNode;
}) {
  return (
    <>
      <span aria-hidden className="relative flex h-6 w-10 items-end justify-center">
        {icon}
        {mark}
      </span>
      <span aria-hidden>{label}</span>
    </>
  );
}

/** How many agents need the person: the live ones blocked on a question, the Agents list's Needs you. */
export const needsYouCount = (terminals: readonly Session[]): number =>
  terminals.filter((terminal) => terminal.state === "live" && agentStatus(terminal) === "blocked").length;

/** The phone lists' Settings, the round gear at the header's end; a dot on it says an update is ready (P1). */
export function PhoneSettingsButton() {
  const update = usePendingUpdate();
  return (
    <Link
      to="/settings"
      aria-label={update === null ? "Settings" : "Settings, update ready"}
      className={cn(buttonVariants({ variant: "ghost" }), "relative size-(--control) rounded-full bg-selected px-0")}
    >
      <Settings aria-hidden />
      {update === null ? null : (
        <span data-slot="settings-dot" className="absolute top-1 right-1 size-1.5 rounded-full bg-brand" />
      )}
    </Link>
  );
}

/**
 * The phone's bottom tabs, docked at the screen's foot: Terminals, Files, Changes and Devices, all four always there
 * (design screens 9 and 10). Monochrome as a platform tab bar is; the current tab is told by weight and `aria-current`,
 * and Terminals carries how many agents need the person.
 */
export function PhoneTabBar({
  section,
  terminals,
  onSection,
}: {
  readonly section: PhoneSection;
  readonly terminals: readonly Session[];
  readonly onSection: (next: PhoneSection) => void;
}) {
  const needsYou = needsYouCount(terminals);
  const tab = (value: PhoneSection, label: string, icon: ReactNode, name: string, mark?: ReactNode) => {
    const current = value === "agents" ? isTerminalsSection(section) : section === value;
    return (
      <button
        type="button"
        className={ITEM}
        aria-label={name}
        aria-current={current ? "page" : undefined}
        onClick={() => onSection(value)}
      >
        <TabFace icon={icon} label={label} mark={mark} />
      </button>
    );
  };
  return (
    <nav
      aria-label="Sections"
      className="flex shrink-0 items-stretch gap-1 border-t border-border bg-chrome px-2 pt-1 pb-[max(0.25rem,var(--safe-bottom))]"
    >
      {tab(
        "agents",
        "Terminals",
        <SquareTerminal />,
        needsYou === 0 ? "Terminals" : `Terminals, ${needsYou} need${needsYou === 1 ? "s" : ""} you`,
        needsYou === 0 ? undefined : (
          <Badge tone="blocked" className="absolute top-0 right-0 h-4 min-w-4 justify-center rounded-full px-1">
            <span data-slot="tab-badge" data-numeric>
              {needsYou}
            </span>
          </Badge>
        ),
      )}
      {tab("files", "Files", <FolderOpen />, "Files")}
      {tab("changes", "Changes", <GitBranch />, "Changes")}
      {tab("devices", "Devices", <MonitorSmartphone />, "Devices")}
    </nav>
  );
}
