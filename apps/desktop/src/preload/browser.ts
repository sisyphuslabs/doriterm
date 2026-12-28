import { ipcRenderer } from "electron";
import {
  BrowserChannel,
  isBrowserState,
  isHandedTurn,
  parseKeyChords,
  type BrowserBridge,
  type HandedTurn,
} from "../shared/browser.ts";

const count = (value: unknown): value is number => Number.isInteger(value) && Number(value) >= 0;

const turnsFrom = async (answer: Promise<unknown>): Promise<readonly HandedTurn[]> => {
  const turns = await answer;
  return Array.isArray(turns) ? turns.filter(isHandedTurn) : [];
};

/** Browser panes (#3091): a web page in a view the main process lays over the pane's box. */
export const browser: BrowserBridge = {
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
  turns: () => turnsFrom(ipcRenderer.invoke(BrowserChannel.turns)),
  handOver: (turn) => turnsFrom(ipcRenderer.invoke(BrowserChannel.handOver, turn)),
  handedPage: async (id) => {
    const page: unknown = await ipcRenderer.invoke(BrowserChannel.handedPage, id);
    return page === "ready" || page === "blank" ? page : "failed";
  },
  giveBack: (id) => turnsFrom(ipcRenderer.invoke(BrowserChannel.giveBack, id)),
  wasGivenBack: async (handover) => (await ipcRenderer.invoke(BrowserChannel.wasGivenBack, handover)) === true,
  snapshot: async (id) => {
    const image: unknown = await ipcRenderer.invoke(BrowserChannel.snapshot, id);
    return typeof image === "string" && image.startsWith("data:image/png;base64,") ? image : null;
  },
  setKeys: async (chords) => void (await ipcRenderer.invoke(BrowserChannel.keys, chords)),
  onKey(listener) {
    const take = (_event: unknown, id: unknown, chord: unknown): void => {
      const [parsed] = parseKeyChords([chord]) ?? [];
      if (typeof id === "string" && parsed !== undefined) listener(id, parsed);
    };
    ipcRenderer.on(BrowserChannel.key, take);
    return () => void ipcRenderer.removeListener(BrowserChannel.key, take);
  },
  onFound(listener) {
    const take = (_event: unknown, id: unknown, found: unknown): void => {
      const active: unknown = Reflect.get(Object(found), "active");
      const total: unknown = Reflect.get(Object(found), "total");
      if (typeof id === "string" && count(active) && count(total)) listener(id, { active, total });
    };
    ipcRenderer.on(BrowserChannel.found, take);
    return () => void ipcRenderer.removeListener(BrowserChannel.found, take);
  },
  onState(listener) {
    const take = (_event: unknown, state: unknown): void => {
      if (isBrowserState(state)) listener(state);
    };
    ipcRenderer.on(BrowserChannel.state, take);
    return () => void ipcRenderer.removeListener(BrowserChannel.state, take);
  },
  onFocus(listener) {
    const take = (_event: unknown, id: unknown): void => {
      if (typeof id === "string") listener(id);
    };
    ipcRenderer.on(BrowserChannel.focus, take);
    return () => void ipcRenderer.removeListener(BrowserChannel.focus, take);
  },
};
