import { INDICATOR_MIN_MS, type ShowTiming, Spinner, StatusBarItem, useShownAfter } from "@doriface/ui";
import { Cable, Globe, WifiOff } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { DirectReason } from "../connection/direct-attempt.ts";
import { directPathAvailable } from "../connection/direct-switch.ts";
import { hostFailure } from "../connection/host-failure.ts";
import { type ConnectionSettings, staysOnThisComputer } from "../connection/settings.ts";
import { connectionStore, useConnection } from "../connection/store.ts";
import { useOnline } from "../pwa/use-online.ts";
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

export interface ConnectionNotice {
  /** The short words: a status bar item. */
  readonly label: string;
  /** The whole sentence: a tooltip, or the phone terminal's notice line. */
  readonly detail: string;
  /** Offline waits on the network, not on a timer: a still glyph, not a spinner. */
  readonly offline: boolean;
}

/**
 * The machine the workspace reconnects to, named while it reaches more than one (#2464): a paired member that drops is
 * said by name, and the view stays on it. One host has no other to be told apart from, so it is not named.
 */
export const reconnectingTo = (settings: Pick<ConnectionSettings, "members" | "hostName">): string =>
  settings.members.length > 1 ? settings.hostName : "";

/** The short words while the link is redialed: `Reconnecting to studio in 4 s`, or without a name or a countdown. */
export function reconnectingLabel(machine: string, seconds: number | null): string {
  const to = machine === "" ? "" : ` to ${machine}`;
  return seconds === null ? `Reconnecting${to}…` : `Reconnecting${to} in ${seconds} s`;
}

/**
 * How long a lost link goes unsaid, and how long its notice then stays. The page keeps the screen it had, resumes the
 * session by itself and reads back what it missed (history-backfill.ts), so a blip, a handover or a host restart needs
 * nothing from the person and says nothing. Only an outage past 10 s is said, in one small item outside the terminal,
 * and half a second on screen keeps it from blinking (#2853, #2033).
 */
export const LINK_NOTICE_TIMING: ShowTiming = { delayMs: 10_000, minMs: INDICATOR_MIN_MS };

/**
 * What to say about the workspace's connection while it is not usable, or null while it is: said only once the link
 * has been gone for {@link LINK_NOTICE_TIMING}, so a blip that recovers shows nothing and none blinks (#2768). A phone's
 * network drops for a moment on every handover, while its session carries on, so Offline waits too (#2853).
 */
export function useConnectionNotice(): ConnectionNotice | null {
  const notice = useCurrentNotice();
  const shown = useOutageShown("link", notice === null ? null : "link");
  const last = useRef<ConnectionNotice | null>(null);
  if (notice !== null) last.current = notice;
  return shown ? (notice ?? last.current) : null;
}

/**
 * The machine of the terminal in view while its line has been down for {@link LINK_NOTICE_TIMING}, else null: hc
 * redials by itself and the keys typed meanwhile wait for it, so a line back within that time says nothing.
 */
export function useAwayShown(away: string | null): string | null {
  const shown = useOutageShown("machine", away);
  const last = useRef<string | null>(null);
  if (away !== null) last.current = away;
  return shown ? (away ?? last.current) : null;
}

/** An outage is due once past its delay: then it shows at once, and stays its minimum. */
const OUTAGE_SHOWN: ShowTiming = { delayMs: 0, minMs: LINK_NOTICE_TIMING.minMs };

/** The outage under way of each kind (the session's link, the line to the machine in view) and when it began. */
const outages = new Map<"link" | "machine", { readonly key: string; readonly since: number }>();

/**
 * Whether an outage is said yet: past {@link LINK_NOTICE_TIMING} from when it began, not from when this view mounted, so
 * a screen that mounts during a long outage (a phone moving between its screens, a window crossing the phone width)
 * says it at once instead of going quiet for another 10 s (#2033).
 */
function useOutageShown(kind: "link" | "machine", key: string | null): boolean {
  if (key === null) outages.delete(kind);
  else if (outages.get(kind)?.key !== key) outages.set(kind, { key, since: Date.now() });
  const since = outages.get(kind)?.since;
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (since === undefined) return undefined;
    const left = LINK_NOTICE_TIMING.delayMs - (Date.now() - since);
    if (left <= 0) {
      setNow(Date.now());
      return undefined;
    }
    const timer = setTimeout(() => setNow(Date.now()), left);
    return () => clearTimeout(timer);
  }, [since]);
  const due = since !== undefined && now - since >= LINK_NOTICE_TIMING.delayMs;
  return useShownAfter(due, OUTAGE_SHOWN);
}

function useCurrentNotice(): ConnectionNotice | null {
  const state = useConnection();
  const online = useOnline();
  const failed = state.phase === "failed" ? state : null;
  const seconds = useSecondsUntil(failed?.retryAt ?? null, Math.ceil((failed?.retryInMs ?? 0) / 1000));
  if (!online && !staysOnThisComputer(connectionStore.settings))
    return { label: "Offline", detail: "Offline. Reconnects when the network is back.", offline: true };
  // The session's socket dropped and the session is carried on over a new one: the workspace stays as it is meanwhile.
  // A dial that failed meanwhile says why and what to do, in the words Settings uses (#2426), never a socket's message.
  if (state.phase === "open" && state.resuming === true) {
    const why =
      state.resumeFailure === undefined ? "the session carries on where it was." : hostFailure(state.resumeFailure);
    const to = reconnectingTo(connectionStore.settings);
    return {
      label: reconnectingLabel(to, null),
      detail: `Reconnecting${to === "" ? "" : ` to ${to}`}: ${why}`,
      offline: false,
    };
  }
  if (state.phase === "open" || state.phase === "unconfigured" || state.phase === "host-failed" || state.stale === null)
    return null;
  const label = reconnectingLabel(reconnectingTo(connectionStore.settings), seconds);
  if (failed === null) return { label, detail: label, offline: false };
  const why = failed.settling === true ? failed.error.message : hostFailure(failed.error);
  return { label, detail: `${label}. ${why}`, offline: false };
}

/**
 * The added machine the terminal in view runs on, while its line is down: keys typed meanwhile wait for it (HeldInput,
 * #1489). Said beside the terminal, in the status bar or the phone's line, never drawn over its output (#2464).
 */
const machineNotice = (machine: string, why: string | null): ConnectionNotice => {
  const sentence = `Reconnecting to ${machine}. Your typing will be sent.`;
  return { label: sentence, detail: why ?? sentence, offline: false };
};

const glyph = (notice: ConnectionNotice, box: "size-3.5" | "size-4") => (
  <span className={`flex shrink-0 items-center justify-center ${box}`}>
    {notice.offline ? <WifiOff aria-hidden /> : <Spinner />}
  </span>
);

/**
 * Status bar item while the workspace on screen is offline or waits for its connection; typing meanwhile is kept. The
 * page reconnects by itself, so it offers nothing to press: the whole sentence is its tooltip.
 */
export function ReconnectStatus() {
  const notice = useConnectionNotice();
  if (notice === null) return null;
  return (
    <span role="status" className="flex min-w-0" title={notice.detail}>
      <StatusBarItem icon={glyph(notice, "size-3.5")}>
        <span className="text-foreground">{notice.label}</span>
      </StatusBarItem>
    </span>
  );
}

/**
 * The status bar item while the focused terminal's machine line is down (useMachineLine names that machine); past the
 * grace its tooltip says why it is not back yet (`why`, machine-down.tsx), while hc keeps redialing by itself.
 */
export function MachineLineStatus({ machine, why }: { readonly machine: string; readonly why: string | null }) {
  const notice = machineNotice(machine, why);
  return (
    <span role="status" className="flex min-w-0" title={notice.detail}>
      <StatusBarItem icon={glyph(notice, "size-3.5")}>
        <span className="text-foreground">{notice.label}</span>
      </StatusBarItem>
    </span>
  );
}

/** The status bar item while the focused terminal's machine is offline; its pane offers Try again in place. */
export function MachineOfflineStatus({ machine }: { readonly machine: string }) {
  const notice: ConnectionNotice = { label: `${machine} is offline`, detail: `${machine} is offline`, offline: true };
  return (
    <span role="status" data-machine-offline className="flex min-w-0" title={notice.detail}>
      <StatusBarItem icon={glyph(notice, "size-3.5")}>
        <span className="text-foreground">{notice.label}</span>
      </StatusBarItem>
    </span>
  );
}

/** Connected is the open session's baseline only while no notice (Reconnecting, Offline) applies. */
export const showsConnected = (phase: string, notice: ConnectionNotice | null): boolean =>
  phase === "open" && notice === null;

/**
 * The bar's quiet baseline while the session is open and nothing is wrong (#1456): a change to Reconnecting or Offline
 * then reads against it. Exactly one connection item shows at a time, since this one gives way to ReconnectStatus.
 */
export function ConnectedStatus() {
  const state = useConnection();
  const notice = useConnectionNotice();
  if (!showsConnected(state.phase, notice)) return null;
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
    </div>
  );
}
