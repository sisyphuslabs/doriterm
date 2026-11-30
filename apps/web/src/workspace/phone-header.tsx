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
import { backWithMotion } from "./phone-back-motion.ts";
import { readoutText, usePinchReadout } from "../terminal/pinch-readout.ts";
import { PhoneTerminalLine } from "./phone-terminal-line.tsx";
import { RouteChip } from "./route-chip.tsx";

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
}

/**
 * The phone terminal's header, one compact row so the terminal keeps its rows: Back (its name says where it goes), the
 * tab's title with its state dot and, muted beside it, where it is (or what the link is doing), then the route chip, a
 * compact count of the other agents that need you so a person can jump straight to them without going back to the list
 * (owner decision 2026-11-26, #2863). Switching tabs and the tab's place (n/m) stay in the bottom tabs bar alone, one
 * strip as in herdr-app (#466).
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
  const where = pinch === null ? `${machine ?? host} · ${space}` : readoutText(pinch);
  return (
    <header
      data-titlebar
      data-phone-top
      className="group/header flex min-h-11 shrink-0 items-center gap-1 border-b border-border bg-chrome pt-[env(safe-area-inset-top)] pr-1.5 pl-[var(--titlebar-inset-start,0.375rem)]"
    >
      <Button
        variant="ghost"
        aria-label={backTo === null ? "Back to agents" : backTo === "" ? "Back" : `Back to ${backTo}`}
        className="min-w-11 shrink-0 px-1.5 text-foreground"
        onClick={(event) => backWithMotion(event.currentTarget, onBack)}
      >
        <ChevronLeft aria-hidden />
        {/* The chevron alone: the title keeps the row (its accessible name still says where Back goes). */}
      </Button>
      <div className="flex min-w-0 flex-1 items-center gap-1">
        {/* The title names the screen in one line, ending in an ellipsis; whole in its tooltip and accessible name. */}
        <h1
          ref={heading}
          title={title}
          aria-label={title}
          className="min-w-0 overflow-hidden text-sm leading-5 font-semibold whitespace-pre text-foreground group-has-[[data-terminal-line]]/header:shrink-[999]"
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
        <div className="flex min-w-3.5 grow shrink-[999] items-center gap-1 has-[[data-terminal-line]]:min-w-0 has-[[data-terminal-line]]:shrink">
          {/* While the link has something to say the agent's state is not known either: the line speaks alone. */}
          <StatusIndicator
            status={agentStatus(terminal)}
            className="size-2.5 shrink-0 group-has-[[data-terminal-line]]/header:hidden"
          />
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
        <span className="contents group-has-[[data-terminal-line]]/header:hidden">
          <RouteChip />
        </span>
      ) : null}
      <NeedsYouPill
        count={waiting}
        compact
        onOpen={() => {
          const next = nextNeedingYou(terminals, terminal.address);
          if (next !== null && next !== terminal.address) onOpen(next);
        }}
      />
      {/* `contents`: an empty slot draws no box and takes no gap; a control in it is one more header item. */}
      <span data-header-action className="contents">
        {action}
      </span>
      <PhoneSessionSheet terminal={terminal} terminals={terminals} title={title} where={where} onOpen={onOpen} />
    </header>
  );
}
