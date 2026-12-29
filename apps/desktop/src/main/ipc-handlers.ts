import { allowedExternal } from "../config/external.ts";
import { terminalLinkTarget } from "../config/terminal-link.ts";
import { isHexColour } from "../config/window.ts";
import { windowOpacity } from "../config/window-material.ts";
import type { HcInstalled } from "@doriface/host/hc-install";
import { parseNoticeContext } from "@doriface/protocol";
import {
  type DesktopNotice,
  type DictationModel,
  type DictationReach,
  type DictationStartAnswer,
  type DirectForwardAnswer,
  type LoopbackSupport,
  type RemoteForwardAnswer,
  type HcInstallAnswer,
  isDesktopNotice,
  type LocalHostEndpoint,
  type LocalHostStartFailed,
  type NoticeAnswer,
  type OwnHostEndpoint,
  type NoticeAuthorization,
  type McpAnswer,
  type McpRequest,
  type PairedDevicesAnswer,
  type PairOfferAnswer,
  type PairOfferRequest,
  type RevokeDeviceAnswer,
  type UpdateReady,
} from "../shared/bridge.ts";
import type { DictationHost, DictationOwner } from "./dictation.ts";
import type { PasteInviteAnswer, PasteTextAnswer } from "../shared/paste-invite.ts";
import { assertAppFrame } from "./app-frame.ts";
import { hcInstaller } from "./install-hc.ts";
import { LocalHostStartError } from "./local-host.ts";
import { MENU_ACTIONS } from "./menu.ts";
import { pasteInvite, type PasteInviteDeps, pasteText } from "./paste-invite.ts";

/** The part of an IPC event the gate reads; `senderFrame` is null once the frame is gone. */
export interface IpcSender {
  readonly senderFrame: { readonly url: string } | null;
  /** The page that sent it: a forward capability is bound to it, so another window cannot use one (#449). */
  readonly sender?: { readonly id: number; send?(channel: string, value: unknown): void } | undefined;
}

/** A page that may own a dictation session: its events are sent to it until it goes (#726). */
export interface IpcOwnerSender extends IpcSender {
  readonly sender: DictationOwner;
}

/** A sender the main process can answer on its own channel as well, as Install herdr-core's progress does. */
export interface IpcReplySender extends IpcSender {
  readonly sender: { readonly id: number; isDestroyed(): boolean; send(channel: string, ...args: unknown[]): void };
}

export interface IpcDeps extends PasteInviteDeps {
  readonly origin: string;
  readonly startLocalHost: () => Promise<LocalHostEndpoint>;
  /** Starts this computer's own host when it is one of these and does not run (`own-host.ts`). */
  readonly startOwnHost: (hostIds: readonly string[]) => Promise<OwnHostEndpoint | undefined>;
  /** Ends the local host; the page's retry starts the next one. */
  readonly restartLocalHost: () => Promise<void>;
  /** Answers the host that already runs here with the digits of this app's own pairing. */
  readonly admitThisApp: (digits: string) => Promise<boolean>;
  /** This computer's pairing offer: `open` replaces a pending one, `state` reads what stands. */
  readonly pairOffer: (request: PairOfferRequest) => Promise<PairOfferAnswer>;
  /** Every device this computer has stored, and revoking one of them from here. */
  readonly pairedDevices: () => Promise<PairedDevicesAnswer>;
  readonly revokeDevice: (id: string) => Promise<RevokeDeviceAnswer>;
  /** This computer's MCP switch and connected clients; `on` and `off` set the switch. */
  readonly mcp: (request: McpRequest) => Promise<McpAnswer>;
  readonly openExternal: (url: string) => Promise<void>;
  readonly setWindowBackground: (color: string) => void;
  /** Moves the workspace's opacity over the window's material and keeps it for the next launch; absent, it is refused. */
  readonly setWindowOpacity?: (opacity: number) => void;
  readonly closeWindow: () => void;
  /** Keep running in the background (#1500): whether it is on, and keeping a new choice for later launches. */
  readonly runInBackground: () => boolean;
  readonly setRunInBackground: (enabled: boolean) => void;
  readonly takePairingLink: () => string | undefined;
  readonly setMenuKeys: (keys: ReadonlyMap<string, string>) => void;
  /** Shows the file dialog for hc and keeps the choice; undefined when it was cancelled. */
  readonly chooseHc: () => Promise<string | undefined>;
  readonly takeUpdate: () => UpdateReady | null;
  /** Quits and installs the staged update; false when none is staged. */
  readonly installUpdate: () => boolean;
  /** Installs herdr-core for this user and keeps it as the hc later starts use; throws HcInstallError with why not. */
  readonly installHc: (onPhase: (phase: string) => void) => Promise<HcInstalled>;
  readonly noticesSupported: () => boolean;
  /** The OS's standing answer about this app's notifications; `unknown` where this shell cannot read one. */
  readonly noticePermission: () => NoticeAuthorization | Promise<NoticeAuthorization>;
  /** Shows one notification and answers whether the OS took it. */
  readonly showNotice: (notice: DesktopNotice) => Promise<NoticeAnswer>;
  /** Keeps the page's saved Direct address only when the shell resolved it itself; a change drops every forward. */
  readonly setDirectTarget: (directUrl: string) => boolean;
  /** One capability for `windowId`, or why the shell will not forward. */
  readonly forwardDirect: (windowId: number) => Promise<DirectForwardAnswer>;
  /** Forgets a capability the page gave up on. */
  readonly cancelDirectForward: (url: string) => boolean;
  readonly forwardLoopback?: (machine: string, port: number) => Promise<RemoteForwardAnswer>;
  readonly closeLoopback?: (machine: string, localPort: number) => Promise<boolean>;
  readonly loopbackSupport?: () => Promise<LoopbackSupport | null>;
  /** The system recognizer's sessions; absent where this build has none (Windows, Linux, a Mac without the addon). */
  readonly dictation?: DictationHost | undefined;
}

/** A start's answer for the page: a host that did not start is a value, any other error still rejects. */
async function started<T>(start: Promise<T>): Promise<T | LocalHostStartFailed> {
  try {
    return await start;
  } catch (error) {
    if (error instanceof LocalHostStartError) return { failure: error.failure };
    throw error;
  }
}

export interface IpcHandlers {
  openExternal(event: IpcSender, candidate: unknown): Promise<boolean>;
  /** A link a terminal printed: any host, but only http, https and mailto (`terminalLinkTarget`). */
  openLink(event: IpcSender, candidate: unknown): Promise<boolean>;
  startLocalHost(event: IpcSender): Promise<LocalHostEndpoint | LocalHostStartFailed>;
  startOwnHost(event: IpcSender, hostIds: unknown): Promise<OwnHostEndpoint | LocalHostStartFailed | null>;
  restartLocalHost(event: IpcSender): Promise<void>;
  admitThisApp(event: IpcSender, digits: unknown): Promise<boolean>;
  /**
   * This computer's pairing offer; anything but the two known requests is refused rather than guessed at. `open`
   * replaces a pending offer and `state` reads it.
   */
  pairOffer(event: IpcSender, candidate: unknown): Promise<PairOfferAnswer | null>;
  pairedDevices(event: IpcSender): Promise<PairedDevicesAnswer>;
  /** A short id only: anything else is refused here, so a hand-edited renderer cannot address a path. */
  revokeDevice(event: IpcSender, candidate: unknown): Promise<RevokeDeviceAnswer | null>;
  /** This computer's MCP switch; anything but the three known requests is refused rather than guessed at. */
  mcp(event: IpcSender, candidate: unknown): Promise<McpAnswer | null>;
  /** Paints the window and the next launch with the in-app theme's background; only `#rrggbb` is taken. */
  setWindowBackground(event: IpcSender, candidate: unknown): Promise<boolean>;
  /** The workspace's opacity over the window's material; only a whole percent within WINDOW_OPACITY is taken. */
  setWindowOpacity(event: IpcSender, candidate: unknown): Promise<boolean>;
  /** Closes the window the way its Close Window item does, so the close events (and the saved placement) run. */
  closeWindow(event: IpcSender): Promise<void>;
  runInBackground(event: IpcSender): Promise<boolean>;
  /** Only a boolean is taken; anything else is refused (false) and changes nothing. */
  setRunInBackground(event: IpcSender, candidate: unknown): Promise<boolean>;
  takePairingLink(event: IpcSender): string | null;
  /** Shows the page's shortcuts in the Shell menu; only its own action ids and short trigger text are taken. */
  setMenuKeys(event: IpcSender, candidate: unknown): Promise<boolean>;
  /** Choose hc: the chosen file's path, or null when the dialog was cancelled. */
  chooseHc(event: IpcSender): Promise<string | null>;
  /** The staged update, or null. */
  takeUpdate(event: IpcSender): UpdateReady | null;
  /** Restart to update: false when no update is staged. */
  installUpdate(event: IpcSender): Promise<boolean>;
  /** Install herdr-core: each phase is sent to the page as it starts; a failure is answered as a value. */
  installHc(event: IpcReplySender): Promise<HcInstallAnswer>;
  noticesSupported(event: IpcSender): Promise<boolean>;
  /** The OS's standing answer about this app's notifications. */
  noticePermission(event: IpcSender): Promise<NoticeAuthorization>;
  /** Shows a native notification; only a known kind and a terminal address are taken, never text. */
  showNotice(event: IpcSender, candidate: unknown): Promise<NoticeAnswer>;
  /** Keeps the page's saved Direct address as the only forward target, checked by the shell itself (#449). */
  setDirectTarget(event: IpcSender, candidate: unknown): Promise<boolean>;
  /** One forward capability for the window that asked, or why the shell will not forward. */
  forwardDirect(event: IpcSender): Promise<DirectForwardAnswer>;
  /** Forgets a capability this window gave up on. */
  cancelDirectForward(event: IpcSender, candidate: unknown): Promise<boolean>;
  forwardLoopback(event: IpcSender, machine: unknown, port: unknown): Promise<RemoteForwardAnswer>;
  closeLoopback(event: IpcSender, machine: unknown, localPort: unknown): Promise<boolean>;
  loopbackSupport(event: IpcSender): Promise<LoopbackSupport | null>;
  /** Where this Mac recognizes the language; none for anything that is not a language tag. */
  dictationAvailable(event: IpcSender, candidate: unknown): Promise<DictationReach>;
  /** One session for the page that asked, after the system's prompts, or why not (as a value); `server` is the person's yes to Apple's servers. */
  dictationStart(event: IpcOwnerSender, candidate: unknown, server: unknown): Promise<DictationStartAnswer>;
  /** Only the page that owns the current session may stop or end it. */
  dictationStop(event: IpcOwnerSender, candidate: unknown): Promise<boolean>;
  dictationAbort(event: IpcOwnerSender, candidate: unknown): Promise<boolean>;
  /** The state of the speech model Korean needs on Windows (#749); null where this build downloads none. */
  dictationModel(event: IpcSender): Promise<DictationModel | null>;
  /** Starts its download and does not wait for it; its states are sent to the page. */
  dictationModelDownload(event: IpcSender): Promise<void>;
  /** Paste invite (#2656): the clipboard's invite link, read only right after the person's own click or key. */
  pasteInvite(event: IpcSender): Promise<PasteInviteAnswer>;
  /** The terminal menu's Paste: the clipboard's text, read only right after the person's own click or key. */
  pasteText(event: IpcSender): Promise<PasteTextAnswer>;
}

const TRIGGER = /^[a-z0-9_+=\-[\];',./`\\]{1,40}$/;

/** The entries the menu can show; one it cannot (another action, or trigger text it does not take) is left out alone. */
function menuKeys(candidate: unknown): Map<string, string> | undefined {
  if (typeof candidate !== "object" || candidate === null || Array.isArray(candidate)) return undefined;
  const keys = new Map<string, string>();
  for (const [action, trigger] of Object.entries(candidate)) {
    if (MENU_ACTIONS.has(action) && typeof trigger === "string" && TRIGGER.test(trigger)) keys.set(action, trigger);
  }
  return keys;
}

/** Every handler refuses senders outside the app origin before doing anything. */
export function ipcHandlers(deps: IpcDeps): IpcHandlers {
  const installHcFor = hcInstaller(deps.installHc);
  return {
    async openExternal(event, candidate) {
      assertAppFrame(event, deps.origin);
      const url = typeof candidate === "string" ? allowedExternal(candidate) : undefined;
      if (url === undefined) return false;
      await deps.openExternal(url);
      return true;
    },
    async openLink(event, candidate) {
      assertAppFrame(event, deps.origin);
      const url = typeof candidate === "string" ? terminalLinkTarget(candidate) : undefined;
      if (url === undefined) return false;
      await deps.openExternal(url);
      return true;
    },
    async startLocalHost(event) {
      assertAppFrame(event, deps.origin);
      return started(deps.startLocalHost());
    },
    async startOwnHost(event, hostIds) {
      assertAppFrame(event, deps.origin);
      if (!Array.isArray(hostIds) || !hostIds.every((id): id is string => typeof id === "string")) return null;
      return started(deps.startOwnHost(hostIds).then((endpoint) => endpoint ?? null));
    },
    async restartLocalHost(event) {
      assertAppFrame(event, deps.origin);
      await deps.restartLocalHost();
    },
    async admitThisApp(event, digits) {
      assertAppFrame(event, deps.origin);
      return typeof digits === "string" && (await deps.admitThisApp(digits));
    },
    async pairOffer(event, candidate) {
      assertAppFrame(event, deps.origin);
      if (candidate !== "open" && candidate !== "open-agent" && candidate !== "state") return null;
      try {
        return await deps.pairOffer(candidate);
      } catch (error) {
        return { state: "unavailable", reason: error instanceof Error ? error.message : String(error) };
      }
    },
    async pairedDevices(event) {
      assertAppFrame(event, deps.origin);
      try {
        return await deps.pairedDevices();
      } catch (error) {
        return { state: "unavailable", reason: error instanceof Error ? error.message : String(error) };
      }
    },
    async mcp(event, candidate) {
      assertAppFrame(event, deps.origin);
      if (candidate !== "state" && candidate !== "on" && candidate !== "off") return null;
      try {
        return await deps.mcp(candidate);
      } catch (error) {
        return { state: "unavailable", reason: error instanceof Error ? error.message : String(error) };
      }
    },
    async revokeDevice(event, candidate) {
      assertAppFrame(event, deps.origin);
      if (typeof candidate !== "string" || !/^[0-9A-F]{8}$/i.test(candidate)) return null;
      try {
        return await deps.revokeDevice(candidate.toUpperCase());
      } catch (error) {
        return { state: "unavailable", reason: error instanceof Error ? error.message : String(error) };
      }
    },
    async setWindowBackground(event, candidate) {
      assertAppFrame(event, deps.origin);
      if (!isHexColour(candidate)) return false;
      deps.setWindowBackground(candidate);
      return true;
    },
    async setWindowOpacity(event, candidate) {
      assertAppFrame(event, deps.origin);
      const opacity = windowOpacity(candidate);
      if (opacity === undefined || deps.setWindowOpacity === undefined) return false;
      deps.setWindowOpacity(opacity);
      return true;
    },
    async closeWindow(event) {
      assertAppFrame(event, deps.origin);
      deps.closeWindow();
    },
    async runInBackground(event) {
      assertAppFrame(event, deps.origin);
      return deps.runInBackground();
    },
    async setRunInBackground(event, candidate) {
      assertAppFrame(event, deps.origin);
      if (typeof candidate !== "boolean") return false;
      deps.setRunInBackground(candidate);
      return true;
    },
    takePairingLink(event) {
      assertAppFrame(event, deps.origin);
      return deps.takePairingLink() ?? null;
    },
    async setMenuKeys(event, candidate) {
      assertAppFrame(event, deps.origin);
      const keys = menuKeys(candidate);
      if (keys === undefined) return false;
      deps.setMenuKeys(keys);
      return true;
    },
    async chooseHc(event) {
      assertAppFrame(event, deps.origin);
      return (await deps.chooseHc()) ?? null;
    },
    takeUpdate(event) {
      assertAppFrame(event, deps.origin);
      return deps.takeUpdate();
    },
    async installUpdate(event) {
      assertAppFrame(event, deps.origin);
      return deps.installUpdate();
    },
    async installHc(event) {
      assertAppFrame(event, deps.origin);
      return installHcFor(event.sender);
    },
    async noticesSupported(event) {
      assertAppFrame(event, deps.origin);
      return deps.noticesSupported();
    },
    async noticePermission(event) {
      assertAppFrame(event, deps.origin);
      return deps.noticePermission();
    },
    async showNotice(event, candidate) {
      assertAppFrame(event, deps.origin);
      if (!isDesktopNotice(candidate)) return { accepted: false, reason: "the notice was refused" };
      const context = parseNoticeContext(Reflect.get(candidate, "context"));
      return deps.showNotice({
        kind: candidate.kind,
        terminal: candidate.terminal,
        ...(context === undefined ? {} : { context }),
      });
    },
    async setDirectTarget(event, candidate) {
      assertAppFrame(event, deps.origin);
      if (typeof candidate !== "string") return false;
      return deps.setDirectTarget(candidate);
    },
    async forwardDirect(event) {
      assertAppFrame(event, deps.origin);
      const windowId = event.sender?.id;
      if (windowId === undefined) return { refused: "no window to forward for" };
      return deps.forwardDirect(windowId);
    },
    async cancelDirectForward(event, candidate) {
      assertAppFrame(event, deps.origin);
      if (typeof candidate !== "string") return false;
      return deps.cancelDirectForward(candidate);
    },
    async forwardLoopback(event, machine, port) {
      assertAppFrame(event, deps.origin);
      if (
        typeof machine !== "string" ||
        machine.length === 0 ||
        machine.length > 128 ||
        !/^[A-Za-z0-9._-]+$/.test(machine) ||
        typeof port !== "number" ||
        !Number.isInteger(port) ||
        port < 1 ||
        port > 65535
      )
        return { refused: "invalid remote loopback target" };
      return (await deps.forwardLoopback?.(machine, port)) ?? { refused: "remote mesh forwarding is unavailable" };
    },
    async closeLoopback(event, machine, localPort) {
      assertAppFrame(event, deps.origin);
      if (
        typeof machine !== "string" ||
        !/^[A-Za-z0-9._-]{1,128}$/.test(machine) ||
        typeof localPort !== "number" ||
        !Number.isInteger(localPort) ||
        localPort < 1 ||
        localPort > 65535
      )
        return false;
      return (await deps.closeLoopback?.(machine, localPort)) ?? false;
    },
    async loopbackSupport(event) {
      assertAppFrame(event, deps.origin);
      return (await deps.loopbackSupport?.()) ?? null;
    },
    async dictationAvailable(event, candidate) {
      assertAppFrame(event, deps.origin);
      return deps.dictation?.reach(candidate) ?? "none";
    },
    async dictationStart(event, candidate, server) {
      assertAppFrame(event, deps.origin);
      if (deps.dictation === undefined) return { refused: "service" };
      return deps.dictation.start(event.sender, candidate, server);
    },
    async dictationStop(event, candidate) {
      assertAppFrame(event, deps.origin);
      return deps.dictation?.stop(event.sender, candidate) ?? false;
    },
    async dictationAbort(event, candidate) {
      assertAppFrame(event, deps.origin);
      return deps.dictation?.abort(event.sender, candidate) ?? false;
    },
    async dictationModel(event) {
      assertAppFrame(event, deps.origin);
      return deps.dictation?.model ?? null;
    },
    async dictationModelDownload(event) {
      assertAppFrame(event, deps.origin);
      deps.dictation?.downloadModel();
    },
    async pasteInvite(event) {
      assertAppFrame(event, deps.origin);
      return pasteInvite(event.sender?.id, deps);
    },
    async pasteText(event) {
      assertAppFrame(event, deps.origin);
      return pasteText(event.sender?.id, deps);
    },
  };
}
