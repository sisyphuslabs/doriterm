import type { HcConnection } from "@doriface/client";
import { terminalSpaceName } from "@doriface/protocol";
import { Button, NeedsYouPill, StatusChip, StatusIndicator } from "@doriface/ui";
import { ChevronLeft } from "lucide-react";
import { type ReactNode, useRef } from "react";
import { useFitsWithin, useFittedLines } from "./fit-lines.ts";
import { agentStatus, nextNeedingYou, waitingBesides } from "./attention.ts";
import { machineOf, type Session, spaceOfAddress, terminalTitle } from "./model.ts";
import { useShown } from "./use-shown.ts";
import { useSpaceSelection } from "./space-selection.ts";
import { PhoneSessionSheet } from "./phone-session-sheet.tsx";
import { readoutText, usePinchReadout } from "../terminal/pinch-readout.ts";
import { PhoneTerminalLine } from "./phone-terminal-line.tsx";
import { RouteChip } from "./route-chip.tsx";
import { frontIcon } from "./tab-live.tsx";

/** What the route chip takes beside the title: its own width and the row's gap. */
const ROUTE_CHIP_ROOM_PX = 48;

/** The needs-you pill outranks how the link runs: on a phone's row only one of them fits beside the title. */
const routeChipShown = (waiting: number): boolean => waiting === 0;

export interface PhoneHeaderProps {
  readonly terminal: Session;
  /** Every session, for the session sheet's next agent that needs you (#1467). */
  readonly terminals: readonly Session[];
  /** Its tab's own name; null when the tab has none, so the terminal's title names the screen. */
  readonly tabTitle: string | null;
  /** This machine's name, for a session on this machine: the place under the title always names the machine. */
  readonly host: string;
  /**
   * The space Back returns to, by name (it was opened from that space's screen); "" while that space is not read yet, so
   * Back is the chevron alone; null when Back goes to the agents.
   */
  readonly backTo: string | null;
  readonly onBack: () => void;
  /** Opens another session, as the session sheet's "next agent that needs you" does. */
  readonly onOpen: (address: string) => void;
  /** One more header control before the switch, such as the mic (#227). */
  readonly action?: ReactNode;
  /** The workspace's connection while it is open, so the second line can say when the terminal's machine is away. */
  readonly connection?: HcConnection | undefined;
  /** The round split button before the session menu (Q's photo P3/P4). */
  readonly split?: ReactNode;
}

/**
 * The phone terminal's header, as Q's photo (P3, P4) draws it: Back, the agent's mark in a chip, the tab's title in bold
 * with its space and machine under it (or what the link is doing), then the route chip, a compact count of the other
 * agents that need you so a person can jump straight to them (owner decision 2026-11-26, #2863), the round split button
 * and the session menu. Switching tabs and the tab's place (n/m) stay in the bottom tabs bar alone (#466).
 */
export function PhoneHeader({
  terminal,
  terminals,
  host,
  tabTitle,
  backTo,
  onBack,
  onOpen,
  action,
  connection,
  split,
}: PhoneHeaderProps) {
  // The tab's own name, else the terminal's title: an agent's or a program's name, never the tab's place among its space's.
  const [now = terminal] = useShown([terminal]);
  const title = tabTitle ?? terminalTitle(now);
  const heading = useRef<HTMLHeadingElement>(null);
  const waiting = waitingBesides(terminals, terminal.address);
  // One line, ending in an ellipsis where it no longer fits (fitted in its own font, never cut by its box). The whole title
  // sets the heading's basis (an unseen copy in it), so the width it is fitted to is the room the row gives it.
  const titleLines = useFittedLines(heading, title, 1);
  // The route chip yields its room to a title that would not fit beside it.
  const chipFits = useFitsWithin(heading, title, ROUTE_CHIP_ROOM_PX);
  const machine = machineOf(terminal.address);
  // Where it is: the layout space whose tab shows it (#404), else where it runs.
  const { spaces } = useSpaceSelection();
  const space = spaceOfAddress(spaces, terminal.address)?.name ?? terminalSpaceName(terminal);
  // While a pinch moves, the line under the title reads the size and grid instead; nothing is drawn over the terminal.
  const pinch = usePinchReadout(terminal.address);
  // Under the title: its space, then the machine it runs on (Q's photo P3/P4: "website · studio").
  const where = pinch === null ? `${space} · ${machine ?? host}` : readoutText(pinch);
  return (
    <header
      data-titlebar
      data-phone-top
      className="group/header flex min-h-11 shrink-0 items-center gap-1 border-b border-border bg-chrome pt-[env(safe-area-inset-top)] pr-1.5 pl-[var(--titlebar-inset-start,0.375rem)]"
    >
      <Button
        variant="ghost"
        aria-label={`${backTo === null ? "Back to agents" : backTo === "" ? "Back" : `Back to ${backTo}`}${
          waiting === 0 ? "" : `, ${waiting} other${waiting === 1 ? "" : "s"} need${waiting === 1 ? "s" : ""} you`
        }`}
        className="relative min-w-11 shrink-0 px-1.5 text-foreground"
        onClick={onBack}
      >
        <ChevronLeft aria-hidden />
        {/* Where the pill gives way (below 430 px), a dot on Back says another agent needs you. */}
        {waiting === 0 ? null : (
          <span
            aria-hidden
            data-back-needs-you
            className="absolute top-2 right-1.5 hidden size-2 rounded-full bg-status-blocked max-[430px]:block"
          />
        )}
        {/* The chevron alone: the title keeps the row (its accessible name still says where Back goes). */}
      </Button>
      {/* What runs there, as the agents list marks its rows: the agent's own mark in a chip. */}
      <span
        data-agent-badge
        className="relative flex size-9 shrink-0 items-center justify-center rounded-lg bg-selected [&>svg]:size-4"
      >
        <span aria-hidden className="contents">
          {frontIcon(terminal)}
        </span>
        {/* Its state at the badge's corner, as the agents list marks a row's badge (Q's photo P1). */}
        <StatusIndicator status={agentStatus(terminal)} className="absolute -right-0.5 -bottom-0.5 size-2.5" />
      </span>
      <div className="flex min-w-0 flex-1 flex-col justify-center py-1">
        {/* The title names the screen in one line, ending in an ellipsis; whole in its tooltip and accessible name. */}
        <h1
          ref={heading}
          title={title}
          aria-label={title}
          className="min-w-0 overflow-hidden text-sm leading-5 font-semibold whitespace-pre text-foreground"
        >
          <span data-title-lines>{titleLines.join("\n")}</span>
          {/* The whole title, unseen and flat, sets the heading's basis: the place beside it gives way before the title does. */}
          <span aria-hidden className="invisible block h-0 overflow-hidden">
            {title}
          </span>
        </h1>
        {/* The dot is the row's status; its word stays in the header for whoever reads it aloud. */}
        <StatusChip status={agentStatus(terminal)} className="sr-only" />
        {/* What the link is doing replaces the muted place in this same row, so the terminal keeps its rows (#2853). The
            dot and the place give way first, as one: the title keeps its characters before the place keeps any. */}
        <div className="flex min-w-0 items-center gap-1">
          <PhoneTerminalLine
            address={terminal.address}
            connection={connection}
            fallback={
              <p
                title={where}
                data-pinch-readout={pinch === null ? undefined : ""}
                className="min-w-0 truncate text-xs leading-tight text-muted-foreground tabular-nums"
              >
                {where}
              </p>
            }
          />
        </div>
      </div>
      {routeChipShown(waiting) && chipFits ? (
        // While the link has something to say, "Local" or "Relay" would be stale: the line speaks instead.
        <span className="contents group-has-[[data-terminal-line]]/header:hidden max-[430px]:hidden">
          <RouteChip />
        </span>
      ) : null}
      {/* Q's photo (P3, P4) keeps a phone's header to Back, badge, title, split and menu: below 430 px the count of the
          others that need you gives way, and the session menu still jumps to the next of them (#1467). */}
      <span className="contents max-[430px]:hidden">
        <NeedsYouPill
          count={waiting}
          compact
          onOpen={() => {
            const next = nextNeedingYou(terminals, terminal.address);
            if (next !== null && next !== terminal.address) onOpen(next);
          }}
        />
      </span>
      {/* `contents`: an empty slot draws no box and takes no gap; a control in it is one more header item. */}
      <span data-header-action className="contents">
        {action}
      </span>
      {split}
      <PhoneSessionSheet terminal={terminal} terminals={terminals} title={title} where={where} onOpen={onOpen} />
    </header>
  );
}
