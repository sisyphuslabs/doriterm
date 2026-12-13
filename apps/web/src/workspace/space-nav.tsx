import { Button, SegmentedControl } from "@doriface/ui";
import { ChevronLeft } from "lucide-react";
import type { ReactNode } from "react";
import type { PhoneSection } from "./phone-route.ts";

/** A space's own views on a phone, switched in place under its nav bar. Devices is not one: it is the root bar's. */
export type SpaceTab = "terminals" | "files" | "changes";

/** The views in their segment's order. */
export const SPACE_TABS: readonly SpaceTab[] = ["terminals", "files", "changes"];

/** Where Back from a space goes, as its label reads ("‹ Spaces"). */
export const SECTION_LABEL: Readonly<Record<PhoneSection, string>> = {
  agents: "Agents",
  spaces: "Spaces",
  devices: "Devices",
  sessions: "Sessions",
};

export interface SpaceNavProps {
  /** The list the space was opened from: Back's label and where it goes. */
  readonly from: PhoneSection;
  readonly onBack: () => void;
  readonly title: string;
  /** Under the title: its machine, its tabs and how many need you. */
  readonly subtitle: string;
  /** The nav bar's trailing controls (+ and ⋯). */
  readonly actions?: ReactNode;
  readonly tab: SpaceTab;
  readonly onTab: (tab: SpaceTab) => void;
  /** Whether the space's Changes can be shown (its machine keeps an inspector); without it the segment has two choices. */
  readonly changes: boolean;
  /** How many agents in the space need the person: a dot on Terminals, and its name says how many. */
  readonly needsYou: number;
}

function TerminalsLabel({ needsYou }: { readonly needsYou: number }) {
  return (
    <span className="relative inline-flex items-center gap-1.5">
      Terminals
      {needsYou === 0 ? null : (
        <>
          <span data-segment-needs-you aria-hidden className="size-2 rounded-full bg-status-blocked" />
          <span className="sr-only">{`, ${needsYou} need${needsYou === 1 ? "s" : ""} you`}</span>
        </>
      )}
    </span>
  );
}

/**
 * A space's nav bar on a phone, one grammar for each of its views: Back labelled with the list it returns to, the
 * trailing actions, then the space's name as a large title with its line, and the segmented control that switches
 * Terminals · Files · Changes in place. The root tab bar stays under the screen (audit F1, F2).
 */
export function SpaceNav(props: SpaceNavProps) {
  const options = [
    { value: "terminals" as const, label: <TerminalsLabel needsYou={props.needsYou} /> },
    { value: "files" as const, label: "Files" },
    ...(props.changes ? [{ value: "changes" as const, label: "Changes" }] : []),
  ];
  const back = SECTION_LABEL[props.from];
  return (
    <header
      data-titlebar
      data-phone-top
      data-slot="space-nav"
      className="flex shrink-0 flex-col gap-1 border-b border-border bg-sidebar pt-(--safe-top) pb-3"
    >
      <div className="flex min-h-13 items-center gap-1 pt-2 pr-4 pl-[var(--titlebar-inset-start,0.25rem)]">
        <Button
          variant="ghost"
          aria-label={`Back to ${back}`}
          className="min-w-11 gap-0.5 px-1.5 text-base font-normal text-foreground"
          onClick={props.onBack}
        >
          <ChevronLeft aria-hidden />
          <span aria-hidden>{back}</span>
        </Button>
        <div className="flex-1" />
        {props.actions}
      </div>
      <div className="flex min-w-0 flex-col gap-0.5 px-4">
        <h1 title={props.title} className="truncate text-2xl leading-tight font-bold tracking-tight text-foreground">
          {props.title}
        </h1>
        <p className="truncate text-xs leading-tight text-muted-foreground tabular-nums">{props.subtitle}</p>
      </div>
      <div className="px-4 pt-2">
        <SegmentedControl
          sliding
          label={`${props.title} views`}
          options={options}
          value={props.tab}
          onValueChange={props.onTab}
        />
      </div>
    </header>
  );
}
