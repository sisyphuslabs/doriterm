import { messageOf } from "@doriface/protocol";
import { type ConnectionSettings, isConfigured } from "./settings.ts";
import { loadPairing, type PairedConnections, type Pairing, type PairingWaitOptions } from "../pair/load-handshake.ts";
import { deviceName } from "../device/device-name.ts";
import { parsePairingFragment } from "../pair/fragment.ts";
import { type DesktopBridge, HostStartError, type HostStartFailure } from "../desktop/bridge.ts";

interface SettingsTarget extends PairedConnections {
  readonly settings: ConnectionSettings;
  update(settings: ConnectionSettings): void;
  start(): void;
  restoring(): void;
  hostStartFailed(failure: HostStartFailure): void;
}

/** Answers this computer's host with the digits of this app's own pairing; whether it was let in. */
type AdmitThisApp = NonNullable<DesktopBridge["admitThisApp"]>;

/** Pairs this app with a host by its device-offer link; the real one runs the relay handshake (`pairAndOpen`). */
export type PairRunningHost = (link: string, target: PairedConnections, admit?: AdmitThisApp) => Promise<void>;

const NOT_LET_IN = "This computer's host did not let Doriterm in. Try again, or restart the host.";
const NOT_LOADED = "A part of Doriterm did not load. Quit and reopen Doriterm, then try again.";

/** Loaded when this app pairs, since no first screen needs it. One that does not load is told like any failed start. */
async function loaded(load: () => Promise<Pairing>): Promise<Pairing["pairAndOpen"]> {
  try {
    return (await load()).pairAndOpen;
  } catch (cause) {
    throw new HostStartError({ code: "unknown", message: NOT_LOADED, details: String(cause) });
  }
}

/** Answers for this app as soon as the host asks about it; an answer the host does not take ends the wait. */
export function answerForThisApp(admit: AdmitThisApp): PairingWaitOptions & { readonly signal: AbortSignal } {
  const given = new AbortController();
  const refused = (): void => given.abort();
  return {
    signal: given.signal,
    onWaiting: ({ digits }) => void admit(digits).then((admitted) => (admitted ? undefined : refused()), refused),
  };
}

/**
 * Pairs this app as a device of the host already running on this computer (#2805, LEAD ruling C): the connection then
 * reaches it over the relay like any paired device, listed on that host and revocable there.
 */
export const pairRunningHost = async (
  link: string,
  target: PairedConnections,
  admit?: AdmitThisApp,
  load: () => Promise<Pairing> = loadPairing,
): Promise<void> => {
  const parsed = parsePairingFragment(new URL(link).hash);
  if (!parsed.ok) throw new HostStartError({ code: "already-running", message: parsed.reason, details: parsed.reason });
  const pairAndOpen = await loaded(load);
  const wait = admit === undefined ? undefined : answerForThisApp(admit);
  try {
    await pairAndOpen(parsed.offer, deviceName(), target, undefined, wait);
  } catch (error) {
    if (wait?.signal.aborted !== true) throw error;
    throw new HostStartError({ code: "already-running", message: NOT_LET_IN, details: NOT_LET_IN });
  }
};

/** Whether a start with these settings opens on the workspace: they name a machine, or this computer's own host. */
export const opensOnWorkspace = (settings: ConnectionSettings, desktop: boolean): boolean =>
  isConfigured(settings) || (desktop && settings.mode === "loopback");

/** Why this computer's host did not start: the shell's typed failure, or any other error as an unknown one. */
export function startFailure(cause: unknown): HostStartFailure {
  if (cause instanceof HostStartError) return cause.failure;
  const message = messageOf(cause);
  return { code: "unknown", message, details: message };
}

/** The device-offer link of a host already running on this computer, when the shell found one. */
const runningOffer = (cause: unknown): string | undefined =>
  cause instanceof HostStartError && cause.failure.code === "already-running" ? cause.failure.offerLink : undefined;

/**
 * Starts this computer's host and points the connection at it; the port and token change per launch. When a host
 * already runs here as a service, the app pairs with it as a device instead of starting a second one (#2805).
 */
export async function startThisComputer(
  bridge: DesktopBridge,
  target: SettingsTarget,
  pair: PairRunningHost = pairRunningHost,
): Promise<void> {
  let endpoint: Awaited<ReturnType<DesktopBridge["startLocalHost"]>>;
  try {
    endpoint = await bridge.startLocalHost();
  } catch (cause) {
    const link = runningOffer(cause);
    if (link === undefined) throw cause;
    return pair(link, target, bridge.admitThisApp);
  }
  target.update({ ...target.settings, mode: "loopback", loopbackUrl: endpoint.url, token: endpoint.token });
}

/**
 * On boot, an app that would reach this computer's own host over the relay starts that host when nothing else runs it
 * (#5208). Nobody else would start it again: it was an earlier app's, which this app paired with, or the app was ended
 * before its choice of this computer was on disk while the mesh it had joined was. The app is then on its own loopback
 * host. With other machines paired it stays on the relay, which the started host answers.
 */
async function bootOnRelay(
  startOwnHost: NonNullable<DesktopBridge["startOwnHost"]>,
  target: SettingsTarget,
  savedMachines: () => Promise<readonly string[]>,
): Promise<void> {
  const saved = target.settings;
  target.restoring();
  // A membership that cannot be read says so on its own (`restoreMembership`).
  const named = saved.hostId !== "";
  const known = named ? [saved.hostId] : await savedMachines().catch(() => []);
  // This computer can be a machine of the mesh the app reaches through another one (#5262). Its host starts beside that
  // connection, which waits for nothing here; the shell logs a start that fails, and the machine then reads offline.
  const startBeside = async (): Promise<void> => {
    const others = (await savedMachines()).filter((hostId) => hostId !== saved.hostId);
    if (others.length > 0) await startOwnHost(others);
  };
  if (target.settings !== saved) return;
  if (known.length === 0) return target.start();
  try {
    const own = await startOwnHost(known);
    if (target.settings !== saved) return;
    if (own === null || saved.members.some(({ hostId }) => hostId !== own.hostId)) {
      target.start();
      if (own === null && named) void startBeside().catch(() => undefined);
      return;
    }
    const { hostId, url, token } = own;
    target.update({ ...saved, mode: "loopback", loopbackUrl: url, token, hostId, hostKey: "", directUrl: "" });
  } catch (cause) {
    if (target.settings !== saved) return;
    // Nothing is dialled for settings that name no machine, so there would be nothing to show the failure on.
    if (saved.hostId === "") target.update({ ...saved, mode: "loopback", loopbackUrl: "", token: "" });
    target.hostStartFailed(startFailure(cause));
  }
}

/**
 * On boot in the desktop app, a saved loopback connection restarts the local host instead of reusing
 * a stale port. It shows as connecting meanwhile, and a choice the user makes before the host answers wins.
 * A host that does not start shows why; the saved link is never tried in its place. A host already running here as a
 * service is paired with once (#2805); the pairing is saved, so a later boot reaches it over the relay.
 */
export async function bootConnection(
  bridge: DesktopBridge | null,
  target: SettingsTarget,
  pair: PairRunningHost = pairRunningHost,
  /** The machines of the meshes this app has joined, as stored. */
  savedMachines: () => Promise<readonly string[]> = async () => [],
): Promise<void> {
  if (bridge === null) return target.start();
  if (target.settings.mode !== "loopback") {
    if (bridge.startOwnHost === undefined) return target.start();
    return bootOnRelay(bridge.startOwnHost, target, savedMachines);
  }
  const saved = target.settings;
  target.restoring();
  try {
    const { url, token } = await bridge.startLocalHost();
    if (target.settings !== saved) return;
    target.update({ ...saved, mode: "loopback", loopbackUrl: url, token });
  } catch (cause) {
    if (target.settings !== saved) return;
    const link = runningOffer(cause);
    if (link === undefined) return target.hostStartFailed(startFailure(cause));
    try {
      await pair(link, target);
    } catch (paired) {
      if (target.settings === saved) target.hostStartFailed(startFailure(paired));
    }
  }
}
