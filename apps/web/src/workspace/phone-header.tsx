import type { HcConnection } from "@doriface/client";
import { terminalSpaceName } from "@doriface/protocol";
import { Button, NeedsYouPill, StatusIndicator } from "@doriface/ui";
import { ChevronLeft } from "lucide-react";
import { type ReactNode, useRef } from "react";
import { useFittedLines } from "./fit-lines.ts";
import { agentStatus, nextNeedingYou, waitingBesides } from "./attention.ts";
import { machineOf, type Session, spaceOfAddress, terminalTitle } from "./model.ts";
import { useShown } from "./use-shown.ts";
import { useSpaceSelection } from "./space-selection.ts";
import { PhoneSessionSheet } from "./phone-session-sheet.tsx";
import { backWithMotion } from "./phone-back-motion.ts";
import { readoutText, usePinchReadout } from "../terminal/pinch-readout.ts";
import { PhoneTerminalLine } from "./phone-terminal-line.tsx";
import { RouteChip } from "./route-chip.tsx";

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
  // While the needs-you pill takes its share of the row, the title keeps one line and ends in an ellipsis: the pill must
  // never make the header taller, or the terminal loses a row on a phone (#2865). Without it, two lines as before.
  const waiting = waitingBesides(terminals, terminal.address);
  const titleLines = useFittedLines(heading, title, 1);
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
      className="flex min-h-11 shrink-0 items-center gap-1 border-b border-border bg-chrome pt-[env(safe-area-inset-top)] pr-1.5 pl-[var(--titlebar-inset-start,0.375rem)]"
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
      <div className="flex min-w-0 flex-1 items-baseline gap-2">
        {/* The title names the screen in one line, ending in an ellipsis; whole in its tooltip and accessible name. */}
        <h1
          ref={heading}
          title={title}
          aria-label={title}
          className="max-w-[60%] min-w-0 shrink-0 overflow-hidden text-sm leading-tight font-semibold text-ellipsis whitespace-pre text-foreground"
        >
          <span data-title-lines>{titleLines.join("\n")}</span>
        </h1>
        <StatusIndicator status={agentStatus(terminal)} className="size-2.5 shrink-0 self-center" />
        {/* What the link is doing replaces the muted place in this same row, so the terminal keeps its rows (#2853). */}
        <div className="min-w-0 flex-1">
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
      <RouteChip />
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
