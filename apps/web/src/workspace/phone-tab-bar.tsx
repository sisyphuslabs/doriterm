import { Badge, buttonVariants, cn } from "@doriface/ui";
import { Link } from "@tanstack/react-router";
import { Inbox, LayoutGrid, MonitorSmartphone, Settings } from "lucide-react";
import { usePendingUpdate } from "../update/update-store.ts";
import { agentStatus } from "./attention.ts";
import type { Session } from "./model.ts";
import { BottomBar } from "./phone-bottom-bar.tsx";
import type { PhoneSection } from "./phone-route.ts";
import { pressTab } from "./tab-motion.ts";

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
 * The phone lists' bottom tabs, docked at the screen's foot: Agents and Spaces (D3). Monochrome as a platform tab bar is;
 * the current tab is told by weight and `aria-current`, and Agents carries how many agents need the person.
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
  return (
    <BottomBar
      label="Sections"
      current={section}
      onTab={(next) => {
        pressTab(next);
        onSection(next);
      }}
      tabs={[
        {
          value: "agents",
          label: "Agents",
          icon: <Inbox />,
          name: needsYou === 0 ? "Agents" : `Agents, ${needsYou} need${needsYou === 1 ? "s" : ""} you`,
          mark:
            needsYou === 0 ? undefined : (
              <Badge tone="blocked" className="absolute top-0 right-0 h-4 min-w-4 justify-center rounded-full px-1">
                <span data-slot="tab-badge" data-numeric>
                  {needsYou}
                </span>
              </Badge>
            ),
        },
        { value: "spaces", label: "Spaces", icon: <LayoutGrid /> },
        { value: "devices", label: "Devices", icon: <MonitorSmartphone /> },
      ]}
    />
  );
}
