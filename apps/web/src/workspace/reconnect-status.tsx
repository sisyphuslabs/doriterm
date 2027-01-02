import { machineOf } from "@doriface/protocol";
import { INDICATOR_MIN_MS, type ShowTiming, Spinner, StatusBarItem, useShownAfter } from "@doriface/ui";
import { Cable, Globe, WifiOff } from "lucide-react";
import type { HcConnection } from "@doriface/client";
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import type { DirectReason } from "../connection/direct-attempt.ts";
import { useCutOff } from "../roster/line-wait.ts";
import { KEY_LATE_MS } from "../connection/input-answers.ts";
import { directPathAvailable } from "../connection/direct-switch.ts";
import { hostFailure } from "../connection/host-failure.ts";
import {
  type ConnectionNotice,
  noAnswer,
  reconnectingLabel,
  reconnectingTo,
  showsConnected,
} from "./connection-notices.ts";
import { sessionInput, watchSilence } from "../connection/session-input.ts";
import { heldOffline } from "../connection/settings.ts";
import { connectionStore, useConnection } from "../connection/store.ts";
import { useOnline } from "../device/use-online.ts";
import { useHold } from "../terminal/typing-state.ts";
import { useMachineLine } from "../terminal/use-machine-line.ts";
import { HostDownHelp } from "./host-down-help.tsx";
import { PHONE_LINE, PHONE_LINE_TEXT } from "./phone-line.ts";

function useSecondsUntil(at: number | null, longest: number): number | null {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (at === null) return undefined;
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, [at]);
  return at === null ? null : Math.max(1, Math.min(longest, Math.ceil((at - now) / 1000)));
}

/**
 * How long a lost link goes unsaid, and how long its notice then stays. The page keeps the screen it had, resumes the
 * session by itself and reads back what it missed (history-backfill.ts), so a blip, a handover or a host restart needs
 * nothing from the person and says nothing. Only an outage past 10 s is said, in one small item outside the terminal,
 * and half a second on screen keeps it from blinking (#2853, #2033).
 */
const LINK_NOTICE_TIMING: ShowTiming = { delayMs: 10_000, minMs: INDICATOR_MIN_MS };

/**
 * What to say about the workspace's connection while it is not usable, or null while it is: said only once the link
 * has been gone for {@link LINK_NOTICE_TIMING}, so a blip that recovers shows nothing and none blinks (#2768). A phone's
 * network drops for a moment on every handover, while its session carries on, so Offline waits too (#2853).
 */
export function useConnectionNotice(): ConnectionNotice | null {
  const silent = useSilent();
  const notice = useCurrentNotice(silent);
  const shown = useOutageShown("link", notice === null ? null : "link", silent ? KEY_LATE_MS : 0);
  return useHeldNotice(notice, shown);
}

/** Whether the open connection's core has left typed input without any sign for {@link KEY_LATE_MS}. */
function useSilent(): boolean {
  const state = useConnection();
  const connection = state.phase === "open" ? state.connection : null;
  return useSyncExternalStore(watchSilence, () => connection !== null && sessionInput.get(connection)?.silent === true);
}

/**
 * The machine of the terminal in view while its line has been down for {@link LINK_NOTICE_TIMING}, else null: hc
 * redials by itself and the keys typed meanwhile wait for it, so a line back within that time says nothing.
 */
function useAwayShown(away: string | null): string | null {
  const shown = useOutageShown("machine", away);
  return useHeldNotice(away, shown);
}

function useHeldNotice<T>(notice: T | null, shown: boolean): T | null {
  const last = useRef<T | null>(null);
  useLayoutEffect(() => {
    if (notice !== null) last.current = notice;
  }, [notice]);
  return shown ? (notice ?? last.current) : null;
}

/** An outage is due once past its delay: then it shows at once, and stays its minimum. */
const OUTAGE_SHOWN: ShowTiming = { delayMs: 0, minMs: LINK_NOTICE_TIMING.minMs };

/** The outage under way of each kind (the session's link, the line to the machine in view) and when it began. */
const outages = new Map<"link" | "machine", { readonly key: string; readonly since: number }>();

/**
 * Whether an outage is said yet: past {@link LINK_NOTICE_TIMING} from when it began, not from when this view mounted, so
 * a screen that mounts during a long outage (a phone moving between its screens, a window crossing the phone width)
 * says it at once instead of going quiet for another 10 s (#2033). `lastedMs`: how long it had lasted when it was noticed.
 */
function useOutageShown(kind: "link" | "machine", key: string | null, lastedMs = 0): boolean {
  if (key === null) outages.delete(kind);
  else if (outages.get(kind)?.key !== key) outages.set(kind, { key, since: Date.now() - lastedMs });
  const since = outages.get(kind)?.since;
  const [now, setNow] = useState(Date.now);
  const due = since !== undefined && now - since >= LINK_NOTICE_TIMING.delayMs;
  useEffect(() => {
    if (since === undefined || due) return undefined;
    // Firefox may fire it a millisecond early by Date.now: then `now` moved, the outage is not due, and what is left is waited.
    const left = Math.max(0, LINK_NOTICE_TIMING.delayMs - (Date.now() - since));
    const timer = setTimeout(() => setNow(Date.now()), left);
    return () => clearTimeout(timer);
  }, [since, now, due]);
  return useShownAfter(due, OUTAGE_SHOWN);
}

function useCurrentNotice(silent: boolean): ConnectionNotice | null {
  const state = useConnection();
  const online = useOnline();
  const failed = state.phase === "failed" ? state : null;
  const seconds = useSecondsUntil(failed?.retryAt ?? null, Math.ceil((failed?.retryInMs ?? 0) / 1000));
  if (heldOffline(online, connectionStore.settings, false))
    return { label: "Offline", detail: "Offline. Reconnects when the network is back.", why: null, offline: true };
  // The session's socket dropped and the session is carried on over a new one: the workspace stays as it is meanwhile.
  // A dial that failed meanwhile says why and what to do, in the words Settings uses (#2426), never a socket's message.
  if (state.phase === "open" && state.resuming === true) {
    const why =
      state.resumeFailure === undefined ? "the session carries on where it was." : hostFailure(state.resumeFailure);
    const to = reconnectingTo(connectionStore.settings);
    return {
      label: reconnectingLabel(to, null),
      detail: `Reconnecting${to === "" ? "" : ` to ${to}`}: ${why}`,
      why: state.resumeFailure === undefined ? null : why,
      offline: false,
    };
  }
  if (silent) return noAnswer(reconnectingTo(connectionStore.settings));
  if (state.phase === "open" || state.phase === "unconfigured" || state.phase === "host-failed" || state.stale === null)
    return null;
  const label = reconnectingLabel(reconnectingTo(connectionStore.settings), seconds);
  if (failed === null) return { label, detail: label, why: null, offline: false };
  const why = failed.settling === true ? failed.error.message : hostFailure(failed.error);
  return { label, detail: `${label}. ${why}`, why, offline: false };
}

/**
 * The added machine the terminal in view runs on, while its line is down: keys typed meanwhile wait for it (HeldInput,
 * #1489), unless its input is held (`held`): then nothing typed is sent, and nothing says that it will be (#5286). Said beside the terminal, in the status bar or the phone's line, never drawn over its output (#2464).
 */
export const machineNotice = (away: MachineAway, why: string | null, held: boolean): ConnectionNotice => {
  const promise = held ? "" : " Your typing will be sent.";
  if (away.offline) {
    const detail = `Offline. Reconnects to ${away.machine} when the network is back.${promise}`;
    return { label: "Offline", detail, why: null, offline: true };
  }
  const sentence = `Reconnecting to ${away.machine}.${promise}`;
  return { label: sentence, detail: why ?? sentence, why, offline: false };
};

/** The added machine of the terminal in view while it cannot be reached, and whether a lost network is why. */
export interface MachineAway {
  readonly machine: string;
  readonly offline: boolean;
}

/**
 * The added machine of the terminal in view while it cannot be reached, past {@link LINK_NOTICE_TIMING}: its line is
 * down, or the network is gone. That line crosses the network even when the workspace's own link stays on this computer,
 * so a loopback workspace says Offline for it under the same rule as every other link (heldOffline, #2283).
 */
export function useMachineAway(connection: HcConnection, address: string, shown: boolean): MachineAway | null {
  const online = useOnline();
  const lineDown = useMachineLine(connection, address, shown);
  const machine = shown ? (machineOf(address) ?? null) : null;
  const offline = machine !== null && heldOffline(online, connectionStore.settings, true);
  const away = useAwayShown(offline ? machine : lineDown);
  return away === null ? null : { machine: away, offline };
}

const glyph = (notice: ConnectionNotice, box: "size-3.5" | "size-4") => (
  <span className={`flex shrink-0 items-center justify-center ${box}`}>
    {notice.offline ? <WifiOff aria-hidden /> : <Spinner />}
  </span>
);

/**
 * The reason beside a line that says it reconnects, for a screen reader: on screen it is a tooltip or a sheet, which says
 * nothing by itself (#2617). A live region of its own, so the seconds the line counts down do not say it again; empty
 * when it mounts, since one that comes with its words is often not read.
 */
export function HeardReason({ why }: { readonly why: string | null }) {
  const [heard, setHeard] = useState<string | null>(null);
  useEffect(() => setHeard(why), [why]);
  return (
    <span role="status" data-heard-reason className="sr-only">
      {heard}
    </span>
  );
}

/**
 * Status bar item while the workspace on screen is offline or waits for its connection; typing meanwhile is kept. The
 * page reconnects by itself, so it offers nothing to press: the whole sentence is its tooltip.
 */
export function ReconnectStatus() {
  const notice = useConnectionNotice();
  if (notice === null) return null;
  return <NoticeStatus notice={notice} />;
}

/**
 * The status bar item while the focused terminal's machine line is down (useMachineLine names that machine); past the
 * grace its tooltip says why it is not back yet (`why`, machine-down.tsx), while hc keeps redialing by itself.
 */
export function MachineLineStatus(props: {
  readonly away: MachineAway;
  readonly why: string | null;
  /** The terminal in view. */
  readonly address: string;
}) {
  return <NoticeStatus notice={machineNotice(props.away, props.why, useHold(props.address) !== null)} />;
}

function NoticeStatus({ notice }: { readonly notice: ConnectionNotice }) {
  return (
    <>
      <span role="status" className="flex min-w-0" title={notice.detail}>
        <StatusBarItem icon={glyph(notice, "size-3.5")}>
          <span className="text-foreground">{notice.label}</span>
        </StatusBarItem>
      </span>
      <HeardReason why={notice.why} />
    </>
  );
}

/** The status bar item while the focused terminal's machine is offline; its pane offers Try again in place. */
export function MachineOfflineStatus({ machine }: { readonly machine: string }) {
  const label = `${machine} is offline`;
  const notice: ConnectionNotice = { label, detail: label, why: null, offline: true };
  return (
    <span role="status" data-machine-offline className="flex min-w-0" title={notice.detail}>
      <StatusBarItem icon={glyph(notice, "size-3.5")}>
        <span className="text-foreground">{notice.label}</span>
      </StatusBarItem>
    </span>
  );
}

/**
 * The bar's quiet baseline while the session is open and nothing is wrong (#1456): a change to Reconnecting or Offline
 * then reads against it. At most one connection item shows at a time: this one goes when the line looks down (#5135), and
 * ReconnectStatus comes once the outage has lasted its 10 s.
 */
export function ConnectedStatus() {
  const state = useConnection();
  const notice = useConnectionNotice();
  const cutOff = useCutOff();
  if (cutOff !== null || !showsConnected(state.phase, notice)) return null;
  return (
    <span data-connected className="flex shrink-0">
      <StatusBarItem icon={<span aria-hidden className="size-1.5 shrink-0 rounded-full bg-online" />}>
        Connected
      </StatusBarItem>
    </span>
  );
}

const DIRECT_REASONS: Record<DirectReason, string> = {
  blocked: "this page can't open ws:// to another machine; use wss://",
  "unusable-address": "the saved address can't be used",
  "no-answer": "no answer within 300 ms",
  "could-not-connect": "could not connect",
  "authentication-failed": "the host key did not match",
};

/**
 * The transport the open session runs on. The relay carries every session (#2070), so the label says Relay; the Direct
 * label and its reasons (#446) are the desktop shell's with the direct path switched on, whose paired host then races
 * direct and whose forwarder is the only thing that may dial one (#1381 §8). A phone shows it in its own bar, whose
 * screen has no tooltip.
 */
export function ConnectionPathItem() {
  const state = useConnection();
  if (state.phase !== "open" || connectionStore.settings.mode !== "relay") return null;
  if (!directPathAvailable()) {
    return (
      <span data-connection-path="relay" className="flex shrink-0" title="Relay: every session goes through the relay.">
        <StatusBarItem icon={<Globe aria-hidden />}>Relay</StatusBarItem>
      </span>
    );
  }
  if (connectionStore.settings.directUrl.trim() === "") return null;
  const direct = state.path === "direct";
  const reason = state.directReason;
  const detail = direct
    ? "Direct: this device reached your host on your network."
    : `Relay: ${reason === undefined ? "the relay carried this session." : DIRECT_REASONS[reason]}.`;
  return (
    <span data-connection-path={state.path} className="flex shrink-0" title={detail}>
      <StatusBarItem icon={direct ? <Cable aria-hidden /> : <Globe aria-hidden />}>
        {direct ? "Direct" : "Relay"}
      </StatusBarItem>
    </span>
  );
}

/**
 * The phone has no status bar: on a list screen, the same notice as one line under the header, only while there is one.
 * A terminal's screen says it in its header's own second line instead (phone-terminal-line.tsx), so the terminal keeps
 * its rows (#2853).
 */
export function ConnectionLine() {
  const notice = useConnectionNotice();
  if (notice === null) return null;
  return (
    <>
      <NoticeLine notice={notice} />
      <HostDownHelp phone />
    </>
  );
}

/** One short line, never wrapped: the page reconnects by itself, so the line only says it does, with nothing to press. */
function NoticeLine({ notice }: { readonly notice: ConnectionNotice }) {
  return (
    <div className={PHONE_LINE}>
      <p
        role="status"
        className={`${PHONE_LINE_TEXT} [&_svg:not([data-slot=spinner])]:mt-0.5 [&_svg:not([data-slot=spinner])]:size-4 [&_svg]:shrink-0 [&_svg]:text-muted-foreground`}
      >
        {glyph(notice, "size-4")}
        <span className="min-w-0 truncate" title={notice.detail}>
          {notice.label}
        </span>
      </p>
      <HeardReason why={notice.why} />
    </div>
  );
}
