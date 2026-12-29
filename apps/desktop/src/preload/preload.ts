import { contextBridge, ipcRenderer } from "electron";
import {
  Channel,
  DICTATION_ARG,
  isDictationEvent,
  isDictationModel,
  isDictationReach,
  isDictationStartAnswer,
  isDirectForward,
  isDirectForwardRefused,
  isLoopbackSupport,
  isRemoteForward,
  isLocalHostEndpoint,
  isLocalHostStartFailed,
  isNoticeAnswer,
  isNoticeAuthorization,
  isMcpAnswer,
  isPairedDevicesAnswer,
  isPairOfferAnswer,
  isRevokeDeviceAnswer,
  isUpdateReady,
  MATERIAL_ARG,
  parsePlatform,
  RELAY_TRAFFIC_ARG,
  VERSION_ARG,
  type DorifaceBridge,
} from "../shared/bridge.ts";
import { installHc } from "./install-hc.ts";
import { isUpdateChannel, isUpdateNotice, isUpdateStatus } from "../shared/update.ts";
import { isPasteInviteAnswer, isPasteTextAnswer } from "../shared/paste-invite.ts";
import { VaultChannel } from "../shared/vault.ts";
import { browser } from "./browser.ts";
import { localFiles } from "./local-files.ts";
import { telemetry } from "./telemetry.ts";
import { coreUpdateChannels, isCoreUpdateAnswer, type CoreUpdateAnswer } from "../shared/core-update.ts";

async function coreUpdateRequest(channel: string): Promise<CoreUpdateAnswer> {
  const answer: unknown = await ipcRenderer.invoke(channel);
  if (!isCoreUpdateAnswer(answer)) throw new Error("The main process returned no core update answer.");
  return answer;
}

const version = process.argv.find((arg) => arg.startsWith(VERSION_ARG))?.slice(VERSION_ARG.length) ?? "0.0.0";
const rawRelayTraffic = process.argv.find((arg) => arg.startsWith(RELAY_TRAFFIC_ARG))?.slice(RELAY_TRAFFIC_ARG.length);
const relayTraffic = rawRelayTraffic === "test" || rawRelayTraffic === "internal" ? rawRelayTraffic : undefined;

/** Dictation through the system recognizer, offered only when the main process loaded it (#726). */
const dictation: Pick<
  DorifaceBridge,
  | "dictationAvailable"
  | "dictationStart"
  | "dictationStop"
  | "dictationAbort"
  | "onDictationEvent"
  | "dictationModel"
  | "dictationModelDownload"
  | "onDictationModel"
> = process.argv.includes(DICTATION_ARG)
  ? {
      async dictationAvailable(lang) {
        const reach: unknown = await ipcRenderer.invoke(Channel.dictationAvailable, lang);
        return isDictationReach(reach) ? reach : "none";
      },
      async dictationStart(lang, server) {
        const answer: unknown = await ipcRenderer.invoke(Channel.dictationStart, lang, server === true);
        return isDictationStartAnswer(answer) ? answer : { refused: "service" };
      },
      async dictationStop(session) {
        const stopped: unknown = await ipcRenderer.invoke(Channel.dictationStop, session);
        return stopped === true;
      },
      async dictationAbort(session) {
        const aborted: unknown = await ipcRenderer.invoke(Channel.dictationAbort, session);
        return aborted === true;
      },
      onDictationEvent(listener) {
        ipcRenderer.on(Channel.dictationEvent, (_event, value: unknown) => {
          if (isDictationEvent(value)) listener(value);
        });
      },
      async dictationModel() {
        const model: unknown = await ipcRenderer.invoke(Channel.dictationModel);
        return isDictationModel(model) ? model : null;
      },
      async dictationModelDownload() {
        await ipcRenderer.invoke(Channel.dictationModelDownload);
      },
      onDictationModel(listener) {
        ipcRenderer.on(Channel.dictationModelChanged, (_event, value: unknown) => {
          if (isDictationModel(value)) listener(value);
        });
      },
    }
  : {};

/** The workspace's opacity over the window's material, offered only in a window drawn over one (#3459 U7). */
const materialOpacity: Pick<DorifaceBridge, "setWindowOpacity"> = process.argv.includes(MATERIAL_ARG)
  ? {
      async setWindowOpacity(opacity) {
        const taken: unknown = await ipcRenderer.invoke(Channel.setWindowOpacity, opacity);
        return taken === true;
      },
    }
  : {};

/** The mesh vault keyholder in the main process: the page sends it calls and gets handles, never a key. */
const vaultKeyholder = {
  call: (request: unknown): Promise<unknown> => ipcRenderer.invoke(VaultChannel.keyholder, request),
  context: (input: unknown): Promise<void> => ipcRenderer.invoke(VaultChannel.context, input),
};

const bridge: DorifaceBridge = {
  ...dictation,
  ...materialOpacity,
  checkCoreUpdate: () => coreUpdateRequest(coreUpdateChannels.check),
  applyCoreUpdate: () => coreUpdateRequest(coreUpdateChannels.apply),
  ...localFiles,
  browser,
  telemetry,
  vaultKeyholder,
  version,
  platform: parsePlatform(process.platform),
  ...(relayTraffic === undefined ? {} : { relayTraffic }),
  async openExternal(url) {
    const opened: unknown = await ipcRenderer.invoke(Channel.openExternal, url);
    return opened === true;
  },
  async openLink(url) {
    const opened: unknown = await ipcRenderer.invoke(Channel.openLink, url);
    return opened === true;
  },
  async startLocalHost() {
    const answer: unknown = await ipcRenderer.invoke(Channel.startLocalHost);
    if (isLocalHostStartFailed(answer)) return { failure: answer.failure };
    if (!isLocalHostEndpoint(answer)) throw new Error("the main process returned no local host endpoint");
    return { url: answer.url, token: answer.token };
  },
  async startOwnHost(hostIds) {
    const answer: unknown = await ipcRenderer.invoke(Channel.startOwnHost, hostIds);
    if (isLocalHostStartFailed(answer)) return { failure: answer.failure };
    if (!isLocalHostEndpoint(answer)) return null;
    const hostId: unknown = Reflect.get(answer, "hostId");
    return typeof hostId === "string" ? { url: answer.url, token: answer.token, hostId } : null;
  },
  async restartLocalHost() {
    await ipcRenderer.invoke(Channel.restartLocalHost);
  },
  async admitThisApp(digits) {
    return (await ipcRenderer.invoke(Channel.admitThisApp, digits)) === true;
  },
  async pairOffer(request) {
    const answer: unknown = await ipcRenderer.invoke(Channel.pairOffer, request);
    if (!isPairOfferAnswer(answer)) throw new Error("the main process returned no pairing offer");
    return answer;
  },
  async pairedDevices() {
    const answer: unknown = await ipcRenderer.invoke(Channel.pairedDevices);
    if (!isPairedDevicesAnswer(answer)) throw new Error("the main process returned no paired device list");
    return answer;
  },
  async revokeDevice(id) {
    const answer: unknown = await ipcRenderer.invoke(Channel.revokeDevice, id);
    if (!isRevokeDeviceAnswer(answer)) throw new Error("the main process returned no revoke answer");
    return answer;
  },
  async mcp(request) {
    const answer: unknown = await ipcRenderer.invoke(Channel.mcp, request);
    if (!isMcpAnswer(answer)) throw new Error("the main process returned no MCP answer");
    return answer;
  },
  onNavigate(listener) {
    ipcRenderer.on(Channel.navigate, (_event, path: unknown) => {
      if (typeof path === "string") listener(path);
    });
  },
  async setWindowBackground(color) {
    const painted: unknown = await ipcRenderer.invoke(Channel.setWindowBackground, color);
    return painted === true;
  },
  async closeWindow() {
    await ipcRenderer.invoke(Channel.closeWindow);
  },
  async runInBackground() {
    const enabled: unknown = await ipcRenderer.invoke(Channel.runInBackground);
    return enabled === true;
  },
  async setRunInBackground(enabled) {
    const kept: unknown = await ipcRenderer.invoke(Channel.setRunInBackground, enabled);
    return kept === true;
  },
  onPairingLink(listener) {
    const take = async (): Promise<void> => {
      const fragment: unknown = await ipcRenderer.invoke(Channel.takePairingLink);
      if (typeof fragment === "string") listener(fragment);
    };
    ipcRenderer.on(Channel.pairingLinkWaiting, () => void take());
    void take();
  },
  onRunAction(listener) {
    ipcRenderer.on(Channel.runAction, (_event, action: unknown) => {
      if (typeof action === "string") listener(action);
    });
  },
  async setMenuKeys(keys) {
    const shown: unknown = await ipcRenderer.invoke(Channel.setMenuKeys, keys);
    return shown === true;
  },
  async chooseHc() {
    const chosen: unknown = await ipcRenderer.invoke(Channel.chooseHc);
    return typeof chosen === "string" ? chosen : null;
  },
  installHc,
  onUpdateReady(listener) {
    const take = async (): Promise<void> => {
      const staged: unknown = await ipcRenderer.invoke(Channel.takeUpdate);
      if (isUpdateReady(staged)) listener({ version: staged.version });
    };
    ipcRenderer.on(Channel.updateReady, () => void take());
    void take();
  },
  async installUpdate() {
    const installing: unknown = await ipcRenderer.invoke(Channel.installUpdate);
    return installing === true;
  },
  onUpdateStatus(listener) {
    let stopped = false;
    const changed = (_event: unknown, status: unknown): void => {
      if (isUpdateStatus(status)) listener(status);
    };
    ipcRenderer.on(Channel.updateStatus, changed);
    // The first status can answer after stop; it reaches no listener then (#2252).
    void ipcRenderer
      .invoke(Channel.updateStatus)
      .then((status: unknown) => stopped || listener(isUpdateStatus(status) ? status : null));
    return () => {
      stopped = true;
      ipcRenderer.removeListener(Channel.updateStatus, changed);
    };
  },
  async updateChannel() {
    const channel: unknown = await ipcRenderer.invoke(Channel.updateChannel);
    return isUpdateChannel(channel) ? channel : null;
  },
  async setUpdateChannel(channel) {
    const kept: unknown = await ipcRenderer.invoke(Channel.setUpdateChannel, channel);
    return kept === true;
  },
  async checkForUpdates() {
    await ipcRenderer.invoke(Channel.checkForUpdates);
  },
  async autoInstallUpdates() {
    const enabled: unknown = await ipcRenderer.invoke(Channel.autoInstallUpdates);
    return typeof enabled === "boolean" ? enabled : null;
  },
  async setAutoInstallUpdates(enabled) {
    const kept: unknown = await ipcRenderer.invoke(Channel.setAutoInstallUpdates, enabled);
    return kept === true;
  },
  onUpdateNotice(listener) {
    let stopped = false;
    const take = async (): Promise<void> => {
      const notice: unknown = await ipcRenderer.invoke(Channel.takeUpdateNotice);
      if (!stopped && isUpdateNotice(notice)) listener(notice);
    };
    const waiting = (): void => void take();
    ipcRenderer.on(Channel.updateNotice, waiting);
    void take();
    return () => {
      stopped = true;
      ipcRenderer.removeListener(Channel.updateNotice, waiting);
    };
  },
  async noticesSupported() {
    const supported: unknown = await ipcRenderer.invoke(Channel.noticesSupported);
    return supported === true;
  },
  async noticePermission() {
    const authorization: unknown = await ipcRenderer.invoke(Channel.noticePermission);
    return isNoticeAuthorization(authorization) ? authorization : "unknown";
  },
  async showNotice(notice) {
    const answer: unknown = await ipcRenderer.invoke(Channel.showNotice, notice);
    return isNoticeAnswer(answer) ? answer : { accepted: false, reason: "the main process returned no answer" };
  },
  onNoticeClick(listener) {
    ipcRenderer.on(Channel.noticeClicked, (_event, terminal: unknown) => {
      if (terminal === null || typeof terminal === "string") listener(terminal);
    });
  },
  async setDirectTarget(directUrl) {
    const kept: unknown = await ipcRenderer.invoke(Channel.setDirectTarget, directUrl);
    return kept === true;
  },
  async forwardDirect() {
    const answer: unknown = await ipcRenderer.invoke(Channel.directForward);
    if (isDirectForward(answer)) return { url: answer.url };
    if (isDirectForwardRefused(answer)) return { refused: answer.refused };
    return { refused: "the shell returned no forward" };
  },
  async cancelDirectForward(url) {
    const cancelled: unknown = await ipcRenderer.invoke(Channel.cancelDirectForward, url);
    return cancelled === true;
  },
  async forwardLoopback(machine, port) {
    const answer: unknown = await ipcRenderer.invoke(Channel.remoteForward, machine, port);
    if (isRemoteForward(answer)) return answer;
    if (isDirectForwardRefused(answer)) return { refused: answer.refused };
    return { refused: "the main process returned no loopback forward" };
  },
  async loopbackSupport() {
    const answer: unknown = await ipcRenderer.invoke(Channel.loopbackSupport);
    return isLoopbackSupport(answer) ? answer : null;
  },
  async closeLoopback(machine, localPort) {
    const closed: unknown = await ipcRenderer.invoke(Channel.remoteForwardClose, machine, localPort);
    return closed === true;
  },
  async pasteInvite() {
    const answer: unknown = await ipcRenderer.invoke(Channel.pasteInvite);
    return isPasteInviteAnswer(answer) ? answer : { refused: "not-invite" };
  },
  async pasteText() {
    const answer: unknown = await ipcRenderer.invoke(Channel.pasteText);
    return isPasteTextAnswer(answer) ? answer : { refused: "gesture" };
  },
};

contextBridge.exposeInMainWorld("doriface", bridge);
