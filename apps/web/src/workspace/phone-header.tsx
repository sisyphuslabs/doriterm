import type { HcConnection } from "@doriface/client";
import { machineOf, terminalSpaceName } from "@doriface/protocol";
import { Button, LeadBadge, NeedsYouPill, StatusChip, StatusIndicator } from "@doriface/ui";
import { ChevronLeft } from "lucide-react";
import { type ReactNode, useRef } from "react";
import { useFitsWithin, useFittedLines } from "./fit-lines.ts";
import { agentStatus, nextNeedingYou, waitingBesides } from "./attention.ts";
import { isLead, type Session, spaceOfAddress, terminalTitle } from "./model.ts";
import { useShown } from "./use-shown.ts";
import { useSpaceSelection } from "../layout/space-selection.ts";
import { PhoneSessionSheet } from "./phone-session-sheet.tsx";
import { readoutText, usePinchReadout } from "../terminal/pinch-readout.ts";
import { PhoneTerminalLine } from "./phone-terminal-line.tsx";
import { RouteChip } from "./route-chip.tsx";
import { agentKind, agentShort } from "./agent-kind.ts";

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
  /** How many panes the terminal's tab has: more than one is said under the title ("2 panes", Q's photo P3). */
  readonly panes?: number;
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
  panes = 1,
}: PhoneHeaderProps) {
  const kind = agentKind(terminal);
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
  const where =
    pinch === null ? `${space} · ${machine ?? host}${panes > 1 ? ` · ${panes} panes` : ""}` : readoutText(pinch);
  return (
    <header
      data-titlebar
      data-phone-top
      className="group/header flex min-h-[calc(3.75rem+var(--safe-top))] shrink-0 items-center gap-1 border-b border-border bg-chrome pt-[calc(var(--safe-top)+0.25rem)] pr-1.5 pb-2 pl-[var(--titlebar-inset-start,0.375rem)]"
    >
      <Button
        variant="ghost"
        aria-label={backTo === null ? "Back to agents" : backTo === "" ? "Back" : `Back to ${backTo}`}
        className="min-w-11 shrink-0 px-1.5 text-foreground"
        onClick={onBack}
      >
        <ChevronLeft aria-hidden />
        {/* The chevron alone: the title keeps the row (its accessible name still says where Back goes). */}
      </Button>
      {/* The agent's short name in a chip (Q's photo P4: "omo"); a plain terminal has none (P3). Its state is told to a
          screen reader only: the photo draws none in the header. */}
      {kind === null ? null : (
        <span
          data-agent-badge
          className="mr-1.5 flex h-9 min-w-9 shrink-0 items-center justify-center rounded-lg bg-selected px-1.5 font-mono text-xs text-muted-foreground"
        >
          {agentShort(kind)}
        </span>
      )}
      <StatusIndicator status={agentStatus(terminal)} className="sr-only" />
      <div className="mr-1 flex min-w-0 flex-1 flex-col justify-center gap-0.5 py-0.5">
        {/* The title names the screen in one line, ending in an ellipsis; whole in its tooltip and accessible name. */}
        <h1
          ref={heading}
          title={title}
          aria-label={title}
          className="min-w-0 overflow-hidden text-[17px] leading-6 font-semibold whitespace-pre text-foreground"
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
          {/* On this line, not beside the title: the title keeps its whole width, and the badge stays while the link speaks. */}
          {isLead(terminal) ? <LeadBadge className="h-4" /> : null}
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
