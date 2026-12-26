import type { HcConnection } from "@doriface/client";
import { Button, Sheet, Spinner } from "@doriface/ui";
import { History, Keyboard, SquareTerminal, TriangleAlert, WifiOff } from "lucide-react";
import { useNavigate } from "@tanstack/react-router";
import { type ReactNode, useState } from "react";
import { dismissHistoryGap, useHistoryGap } from "../terminal/history-gap-notice.ts";
import { endedLineDetail, endedLineLabel, endedNotices, useEndedNotices } from "./ended-notice.ts";
import { useHold } from "../terminal/typing-state.ts";
import { unsentInput } from "../terminal/unsent-notice.ts";
import { type ConnectionNotice, GAP_DETAIL } from "./connection-notices.ts";
import { useHostDownWhy, useHostNeedsPerson } from "./host-down.ts";
import { useMachineDownWhy } from "./machine-down.tsx";
import {
  HeardReason,
  machineNotice,
  type MachineAway,
  useConnectionNotice,
  useMachineAway,
} from "./reconnect-status.tsx";
import { useNow } from "./use-now.ts";

/** Which of the link's states the line says; also the attribute a spec finds it by. */
type Kind = "reconnecting" | "offline" | "host-down" | "machine-away" | "history-gap" | "unsent" | "ended";

interface Line {
  readonly kind: Kind;
  /** One short line: what is going on, never more than the header's second line holds. */
  readonly label: string;
  /** The whole explanation, in the sheet the line opens. */
  readonly detail: string;
  readonly action?: { readonly label: string; readonly run: () => unknown } | undefined;
}

/** The attribute each state carries, as the lines under the header carried it, so a spec finds it where it is now. */
const MARK: Record<Kind, string> = {
  reconnecting: "data-header-reconnecting",
  offline: "data-header-offline",
  "host-down": "data-host-down",
  "machine-away": "data-header-reconnecting",
  "history-gap": "data-history-gap-status",
  unsent: "data-unsent-input",
  ended: "data-ended-notice",
};

/**
 * The workspace's own link, as the page says it: offline, why the host cannot be reached past the grace, or redialing.
 * The page redials by itself, so only a failure no redial can fix offers something to do: Settings (`settings`).
 */
function linkLine(notice: ConnectionNotice, hostDown: string | null, settings: (() => unknown) | null): Line {
  if (notice.offline) return { kind: "offline", label: "Offline", detail: notice.detail };
  // The page redials by itself: the line says it reconnects, and why it has not yet is in the sheet. Only a failure a
  // redial cannot fix is a line of its own, with the one thing to do about it.
  if (hostDown !== null && settings !== null)
    return {
      kind: "host-down",
      label: "Can't connect",
      detail: hostDown,
      action: { label: "Settings", run: settings },
    };
  return { kind: "reconnecting", label: notice.label, detail: hostDown ?? notice.detail };
}

const glyph = (kind: Kind): ReactNode => {
  if (kind === "reconnecting" || kind === "machine-away") return <Spinner />;
  if (kind === "offline") return <WifiOff aria-hidden className="size-3 shrink-0 text-muted-foreground" />;
  if (kind === "history-gap") return <History aria-hidden className="size-3 shrink-0 text-muted-foreground" />;
  if (kind === "unsent") return <Keyboard aria-hidden className="size-3 shrink-0 text-muted-foreground" />;
  if (kind === "ended") return <SquareTerminal aria-hidden className="size-3 shrink-0 text-muted-foreground" />;
  return <TriangleAlert aria-hidden className="size-3 shrink-0 text-muted-foreground" />;
};

/**
 * One state of the link in the header's second line, at that line's height: its words open a sheet with the whole
 * explanation, and its one action sits at the end of the line. The terminal under the header never gives up a row for
 * it, and nothing is drawn over the terminal (#2853, #2464).
 */
function LineView({ line }: { readonly line: Line }) {
  const [open, setOpen] = useState(false);
  const run = (): void => {
    setOpen(false);
    void line.action?.run();
  };
  return (
    // The line is the live region, outside its buttons: a button's children are presentational, so a status inside one
    // may never be announced (#2908 review).
    <div
      {...{ [MARK[line.kind]]: "" }}
      role="status"
      data-terminal-line={line.kind}
      // While it shows, the header's title gives up its room first and the route chip steps aside (phone-header.tsx);
      // only past that do its words end in an ellipsis, never its action. The whole text is in the sheet they open.
      className="flex min-w-0 items-center gap-1 text-xs leading-tight"
    >
      <Sheet
        title={line.label}
        side="bottom"
        open={open}
        onOpenChange={setOpen}
        trigger={
          <button
            type="button"
            className="flex min-w-0 items-center gap-1 text-left text-foreground"
            aria-label={`${line.label}: details`}
          >
            {/* Under 360 px the words alone: the glyph's 16 px is what keeps the words and the action whole (#2908). */}
            <span className="contents max-[359px]:hidden">{glyph(line.kind)}</span>
            <span data-terminal-line-label className="min-w-0 truncate">
              {line.label}
            </span>
          </button>
        }
      >
        <p data-terminal-line-detail className="text-base text-pretty text-foreground">
          {line.detail}
        </p>
        {line.action === undefined ? null : (
          <Button className="mt-4 w-full" onClick={run}>
            {line.action.label}
          </Button>
        )}
      </Sheet>
      {line.action === undefined ? null : (
        // Text-high, so the line keeps the header's height. Its 44 pt touch target is centred on the line, inside the one-row
        // header, never past it: the terminal pane under it would take the taps (#2908 review).
        <button
          type="button"
          data-terminal-line-action
          onClick={() => void line.action?.run()}
          className="relative shrink-0 font-semibold text-foreground after:absolute after:-inset-x-2 after:top-[calc((100%-2.75rem)/2)] after:bottom-[calc((100%-2.75rem)/2)] after:content-['']"
        >
          {line.action.label}
        </button>
      )}
    </div>
  );
}

/** The terminal's own notes, typed input that was not sent first, else `fallback`. */
function GapOr({ address, fallback }: { readonly address: string; readonly fallback: ReactNode }) {
  const cause = useHistoryGap(address);
  const unsent = unsentInput.use(address);
  const held = useHold(address) !== null;
  if (unsent !== null)
    return (
      <LineView
        line={{
          kind: "unsent",
          ...unsent,
          // Only the terminal's own notice can answer it while its input is held.
          ...(held ? {} : { action: { label: "Dismiss", run: () => unsentInput.dismiss(address) } }),
        }}
      />
    );
  if (cause === null) return fallback;
  return (
    <LineView
      line={{
        kind: "history-gap",
        label: "Some output may be missing",
        detail: GAP_DETAIL[cause],
        action: { label: "Dismiss", run: () => dismissHistoryGap(address) },
      }}
    />
  );
}

function MachineAwayLine(props: {
  readonly connection: HcConnection;
  readonly address: string;
  readonly away: MachineAway;
}) {
  const { machine, offline } = props.away;
  const why = useMachineDownWhy(props.connection, machine);
  const { detail } = machineNotice(props.away, why, useHold(props.address) !== null);
  // Its line needs the network even when the workspace's own link does not, so a lost network is said as Offline (#2283).
  if (offline) return <LineView line={{ kind: "offline", label: "Offline", detail }} />;
  return (
    <>
      <LineView line={{ kind: "machine-away", label: `Reconnecting to ${machine}`, detail }} />
      <HeardReason why={why} />
    </>
  );
}

function MachineOrGap(props: {
  readonly connection: HcConnection;
  readonly address: string;
  readonly fallback: ReactNode;
}) {
  const away = useMachineAway(props.connection, props.address, true);
  if (away === null) return <GapOr address={props.address} fallback={props.fallback} />;
  return <MachineAwayLine connection={props.connection} address={props.address} away={away} />;
}

/**
 * The phone terminal header's second line: what the link is doing when that needs saying, else `fallback` (where the
 * terminal lives). The workspace's own link first (offline, its host past the grace, redialing), then the terminal's
 * machine line, then its own notes (typed input that was not sent, output that may be missing), and last a terminal that
 * ended from outside: that one waits until it is dismissed, and must not cover what is said about the terminal in view.
 */
export function PhoneTerminalLine(props: {
  readonly address: string;
  /** The workspace's connection while it is open; its machines' lines are read on it. */
  readonly connection?: HcConnection | undefined;
  readonly fallback: ReactNode;
}) {
  const notice = useConnectionNotice();
  const hostDown = useHostDownWhy();
  const navigate = useNavigate();
  const ended = useEndedNotices();
  const now = useNow(60_000, ended.length > 0);
  const settings = useHostNeedsPerson() ? () => navigate({ to: "/settings" }) : null;
  if (notice !== null)
    return (
      <>
        <LineView line={linkLine(notice, hostDown, settings)} />
        <HeardReason why={notice.offline ? null : (hostDown ?? notice.why)} />
      </>
    );
  const rest =
    ended.length === 0 ? (
      props.fallback
    ) : (
      <LineView
        line={{
          kind: "ended",
          label: endedLineLabel(ended, now),
          detail: endedLineDetail(ended, now),
          action: { label: "Dismiss", run: endedNotices.dismiss },
        }}
      />
    );
  if (props.connection === undefined) return <GapOr address={props.address} fallback={rest} />;
  return <MachineOrGap connection={props.connection} address={props.address} fallback={rest} />;
}
