import { contextBridge, ipcRenderer } from "electron";
import {
  Channel,
  DICTATION_ARG,
  isDictationEvent,
  isDictationReach,
  isDictationStartAnswer,
  isDirectForward,
  isDirectForwardRefused,
  isHcInstallAnswer,
  isLocalHostEndpoint,
  isLocalHostStartFailed,
  isNoticeAnswer,
  isNoticeAuthorization,
  isMcpAnswer,
  isPairedDevicesAnswer,
  isPairOfferAnswer,
  isRevokeDeviceAnswer,
  isUpdateReady,
  parsePlatform,
  VERSION_ARG,
  type DorifaceBridge,
} from "../shared/bridge.ts";
import { isUpdateChannel, isUpdateStatus } from "../shared/update.ts";
import { isPasteInviteAnswer } from "../shared/paste-invite.ts";
import { VaultChannel } from "../shared/vault.ts";
import { BrowserChannel, isBrowserState, type BrowserBridge } from "../shared/browser.ts";
import { localFiles } from "./local-files.ts";

const version = process.argv.find((arg) => arg.startsWith(VERSION_ARG))?.slice(VERSION_ARG.length) ?? "0.0.0";

/** Dictation through the system recognizer, offered only when the main process loaded it (#726). */
const dictation: Pick<
  DorifaceBridge,
  "dictationAvailable" | "dictationStart" | "dictationStop" | "dictationAbort" | "onDictationEvent"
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
    }
  : {};

/** The mesh vault keyholder in the main process: the page sends it calls and gets handles, never a key. */
const vaultKeyholder = {
  call: (request: unknown): Promise<unknown> => ipcRenderer.invoke(VaultChannel.keyholder, request),
};

/** Browser panes (#3091): a web page in a view the main process lays over the pane's box. */
const browser: BrowserBridge = {
  show: async (id, url, bounds) => void (await ipcRenderer.invoke(BrowserChannel.show, id, url, bounds)),
  hide: async (id) => void (await ipcRenderer.invoke(BrowserChannel.hide, id)),
  close: async (id) => void (await ipcRenderer.invoke(BrowserChannel.close, id)),
  command: async (id, command) => void (await ipcRenderer.invoke(BrowserChannel.command, id, command)),
  grant: async (id, key) => {
    const port: unknown = Reflect.get(Object(await ipcRenderer.invoke(BrowserChannel.grant, id, key)), "port");
    if (typeof port !== "number") throw new Error("the app opened no port for the agent");
    return { port };
  },
  revoke: async (id) => void (await ipcRenderer.invoke(BrowserChannel.revoke, id)),
  snapshot: async (id) => {
    const image: unknown = await ipcRenderer.invoke(BrowserChannel.snapshot, id);
    return typeof image === "string" && image.startsWith("data:image/png;base64,") ? image : null;
  },
  onState(listener) {
    const take = (_event: unknown, state: unknown): void => {
      if (isBrowserState(state)) listener(state);
    };
    ipcRenderer.on(BrowserChannel.state, take);
    return () => void ipcRenderer.removeListener(BrowserChannel.state, take);
  },
};

const bridge: DorifaceBridge = {
  ...dictation,
  ...localFiles,
  browser,
  vaultKeyholder,
  version,
  platform: parsePlatform(process.platform),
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
  async restartLocalHost() {
    await ipcRenderer.invoke(Channel.restartLocalHost);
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
  async installHc(onPhase) {
    const phase = (_event: unknown, name: unknown): void => {
      if (typeof name === "string") onPhase(name);
    };
    ipcRenderer.on(Channel.hcInstallPhase, phase);
    try {
      const answer: unknown = await ipcRenderer.invoke(Channel.installHc);
      if (!isHcInstallAnswer(answer)) throw new Error("the main process returned no install answer");
      return answer;
    } finally {
      ipcRenderer.removeListener(Channel.hcInstallPhase, phase);
    }
  },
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
  async pasteInvite() {
    const answer: unknown = await ipcRenderer.invoke(Channel.pasteInvite);
    return isPasteInviteAnswer(answer) ? answer : { refused: "not-invite" };
  },
};

contextBridge.exposeInMainWorld("doriface", bridge);
