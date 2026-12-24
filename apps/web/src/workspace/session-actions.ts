import type { HcConnection } from "@doriface/client";
import {
  END_LABEL,
  HcRpcError,
  type Terminal,
  type TerminalKillParams,
  type TerminalLabelParams,
  type TerminalRmParams,
} from "@doriface/protocol";
import type { Layout } from "./use-layout.ts";

/**
 * The label a renamed session carries; terminalTitle reads it before hc's name and the program's title. herdr-app's
 * label rules (docs/labels.md, "Adding more") put state clients share in a herdr.-prefixed label, so every herdr
 * client can read it and a bare key cannot collide with a user's or an agent's own labels (D22).
 */
export const TITLE_LABEL = "herdr.name";

/** The hc calls a session action makes. */
export interface SessionCalls {
  readonly label: (params: TerminalLabelParams) => Promise<unknown>;
  readonly kill: (params: TerminalKillParams) => Promise<Pick<Terminal, "state">>;
  readonly rm: (params: TerminalRmParams) => Promise<unknown>;
}

export function sessionCalls(connection: HcConnection): SessionCalls {
  return {
    label: (params) => connection.call("terminal.label", params),
    kill: (params) => connection.call("terminal.kill", params),
    rm: (params) => connection.call("terminal.rm", params),
  };
}

/** Names a session for every client: a label on the terminal, or no label when the name is cleared. */
export async function renameSession(calls: SessionCalls, address: string, name: string): Promise<void> {
  await calls.label({ terminal: address, labels: { [TITLE_LABEL]: name.trim() } });
}

/**
 * Renames a terminal for every client and, when one tab shows only it, that tab too: the same name in this app's strip,
 * herdr-app's (which reads a tab by its own name) and every client that reads the label. A tab in no document yet has no
 * name of its own to keep.
 */
export async function renameTerminalAndTab(
  calls: SessionCalls,
  layout: Pick<Layout, "tabs" | "renameTab">,
  address: string,
  name: string,
): Promise<void> {
  await renameSession(calls, address, name);
  const tab = layout.tabs.find((each) => each.panes.length === 1 && each.panes[0]?.address === address);
  if (tab !== undefined && !tab.transient) await layout.renameTab(tab.key, name.trim());
}

/**
 * Ends in flight, by address. An End belongs to the session, not to the screen that asked for it: the program's exit
 * closes that screen before End's terminal.rm goes out, and a page closed then would leave the terminal finished.
 */
const ending = new Map<string, Promise<void>>();

/** Removed meanwhile (another client, the host, or an earlier attempt's removal arriving late): what End is for. */
export const isGone = (cause: unknown): boolean => cause instanceof HcRpcError && cause.kind === "not_found";

/** A removal that reached the core before the kill was done: a host older than #1271 does not hold it back. */
const isLive = (cause: unknown): boolean => cause instanceof HcRpcError && cause.kind === "live";

/**
 * Takes End's mark off a terminal whose End did not kill it, so a later finish of its program is not taken for End's.
 * An empty value removes the label.
 */
export async function takeBackEnd(calls: SessionCalls, address: string): Promise<void> {
  try {
    await calls.label({ terminal: address, labels: { [END_LABEL]: "" } });
  } catch (cause) {
    if (!isGone(cause)) throw cause;
  }
}

/**
 * What a failed End rejects with: its own cause, and whether this End left no program running (it killed it, or found
 * it already gone) before terminal.rm or the END label call failed. Such a session has ended, though End reported an
 * error (#1342). The outcome belongs to this End alone, so a second End of the same session cannot change it (#1855).
 */
export class EndFailed extends Error {
  readonly address: string;
  readonly killed: boolean;

  constructor(address: string, killed: boolean, cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause), { cause });
    this.name = "EndFailed";
    this.address = address;
    this.killed = killed;
  }
}

/** Whether a failed End still ended its session's program (EndFailed.killed): only its cleanup failed. */
export const endedAnyway = (cause: unknown): boolean => cause instanceof EndFailed && cause.killed;

async function killAndRemove(calls: SessionCalls, address: string): Promise<void> {
  // The mark leaves with the kill, so a page closed before terminal.rm goes out still has the host remove it (END_LABEL).
  const marked = calls.label({ terminal: address, labels: { [END_LABEL]: "1" } });
  let killed = false;
  const killing = calls.kill({ terminal: address });
  // Sent with the kill, so End costs one round trip: the host holds it until the kill is answered (attachAfterRun).
  const removal = calls.rm({ terminal: address });
  removal.catch(() => undefined);
  const removed = (async () => {
    let ended: Pick<Terminal, "state">;
    try {
      ended = await killing;
    } catch (cause) {
      // A terminal already gone has no program left: End has done what it is for, whatever else then fails.
      killed = isGone(cause);
      throw cause;
    }
    killed = true;
    if (ended.state !== "finished") return;
    try {
      await removal;
    } catch (cause) {
      if (!isLive(cause)) throw cause;
      await calls.rm({ terminal: address });
    }
  })();
  const failed = (await Promise.allSettled([marked, removed])).find(
    (outcome) => outcome.status === "rejected" && !isGone(outcome.reason),
  );
  if (failed?.status !== "rejected") return;
  if (!killed) {
    await takeBackEnd(calls, address).catch((cause: unknown) =>
      console.error(`take End's mark off ${address}: ${String(cause)}`),
    );
  }
  throw new EndFailed(address, killed, failed.reason);
}

/** One failed End of a tab's close, with the name its session is shown by. */
export interface EndFailure {
  readonly name: string;
  readonly cause: unknown;
}

const reason = (cause: unknown): string => (cause instanceof Error ? cause.message : String(cause)).replace(/\.$/, "");

/**
 * The notice for a tab's failed Ends, shown once the tab is gone (#1278): each session by name with its own cause, and
 * only the ones whose program is still running said to keep running and open as tabs again (#2122). A session whose
 * kill went through has ended though its removal failed, and is not adopted back (#1838).
 */
export function endFailureNotice(failures: readonly EndFailure[]): {
  readonly title: string;
  readonly description: string;
} {
  const kept = failures.filter((failure) => !endedAnyway(failure.cause));
  const ended = failures.filter((failure) => endedAnyway(failure.cause));
  const lines = [
    ...kept.map((failure) => `${failure.name} did not end: ${reason(failure.cause)}.`),
    ...ended.map((failure) => `${failure.name} ended, but removing it failed: ${reason(failure.cause)}.`),
  ];
  if (kept.length === 1) {
    const who = ended.length === 0 ? "It" : kept[0]?.name;
    lines.push(`${who} keeps running outside any tab, and opens as a tab again within a few seconds.`);
  }
  if (kept.length > 1) {
    lines.push(
      `${ended.length === 0 ? "They" : "Those that did not end"} keep running outside any tab, and open as tabs again within a few seconds.`,
    );
  }
  const [one] = kept.length > 0 ? kept : ended;
  const title =
    kept.length > 0
      ? kept.length === 1
        ? `${one?.name} did not end`
        : `${kept.length} sessions did not end`
      : ended.length === 1
        ? `${one?.name} ended, but was not removed`
        : `${ended.length} sessions ended, but were not removed`;
  return { title, description: lines.join(" ") };
}

/**
 * Why a terminal leaves this screen: `here`, the person closed it here or its program ended by itself; or `ended`, it is
 * over for a reason this screen does not know.
 */
type Going = "here" | "ended";
const going = new Map<string, Going>();

/** The terminal at `address` leaves its pane because the person closed it here, or because its program ended by itself. */
export const expectToGo = (address: string): void => void going.set(address, "here");

/** This screen takes the pane of the terminal at `address` away because it is over. */
export const goesEnded = (address: string): void => {
  if (!going.has(address)) going.set(address, "ended");
};

/** Why the terminal at `address` leaves, undefined while it stays or when only the layout lost it. */
export const whyGoing = (address: string): Going | undefined => going.get(address);

/** The terminal at `address` is in view again, or another one under its address. */
export const stays = (address: string): void => void going.delete(address);

/** Ends the program (hangup, then terminate, then kill) and removes the finished terminal from hc. */
export function endSession(calls: SessionCalls, address: string): Promise<void> {
  expectToGo(address);
  const run = killAndRemove(calls, address);
  ending.set(address, run);
  const settle = (): void => {
    if (ending.get(address) === run) ending.delete(address);
  };
  run.then(settle, (cause: unknown) => {
    settle();
    if (!endedAnyway(cause)) stays(address);
  });
  return run;
}

/** Whether an End of this session is in flight from this page. */
export const endingNow = (address: string): boolean => ending.has(address);

/** Runs `then` once no End of this session is in flight: at once, or when that End has removed the terminal or failed. */
export function afterEnd(address: string, then: () => void): void {
  const run = ending.get(address);
  if (run === undefined) then();
  else run.then(then, then);
}
