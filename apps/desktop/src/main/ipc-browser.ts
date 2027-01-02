import { ipcMain } from "electron";
import {
  BrowserChannel,
  browsableUrl,
  isBrowserBounds,
  isPageGiven,
  parseBrowserCommand,
  parseKeyChords,
} from "../shared/browser.ts";
import { assertAppFrame } from "./app-frame.ts";
import type { BrowserViews } from "./browser-views.ts";
import type { HandedTurns } from "./handed-turns.ts";
import type { PaneCdpGateway } from "./pane-cdp.ts";

const paneId = (value: unknown): string => {
  if (typeof value !== "string" || value === "" || value.length > 200)
    throw new Error("a browser pane id is a short string");
  return value;
};

/** The browser pane's calls, from the app's own page only; a URL that is not a web page or bounds that are not a box are refused. */
export function registerBrowserIpc(
  origin: string,
  views: BrowserViews,
  agents: PaneCdpGateway,
  turns: HandedTurns,
): void {
  ipcMain.handle(BrowserChannel.show, (event, id: unknown, url: unknown, bounds: unknown) => {
    assertAppFrame(event, origin);
    const page = browsableUrl(url);
    if (page === null || !isBrowserBounds(bounds)) throw new Error("a browser pane shows a web page in a box");
    views.show(paneId(id), page, bounds);
  });
  ipcMain.handle(BrowserChannel.hide, (event, id: unknown) => {
    assertAppFrame(event, origin);
    views.hide(paneId(id));
  });
  ipcMain.handle(BrowserChannel.close, (event, id: unknown) => {
    assertAppFrame(event, origin);
    views.close(paneId(id));
  });
  ipcMain.handle(BrowserChannel.command, (event, id: unknown, command: unknown) => {
    assertAppFrame(event, origin);
    const parsed = parseBrowserCommand(command);
    if (parsed === null) throw new Error("not a browser command");
    views.command(paneId(id), parsed);
  });
  ipcMain.handle(BrowserChannel.keys, (event, chords: unknown) => {
    assertAppFrame(event, origin);
    const parsed = parseKeyChords(chords);
    if (parsed === null) throw new Error("the app's keys are a short list of key chords");
    views.setKeys(parsed);
  });
  ipcMain.handle(BrowserChannel.grant, async (event, id: unknown, key: unknown) => {
    assertAppFrame(event, origin);
    if (typeof key !== "string") throw new Error("a grant key is a SHA-256 in hex");
    const pane = paneId(id);
    const granted = await agents.grant(pane, key);
    views.closePopups(pane);
    return granted;
  });
  ipcMain.handle(BrowserChannel.revoke, (event, id: unknown) => {
    assertAppFrame(event, origin);
    agents.revoke(paneId(id));
  });
  ipcMain.handle(BrowserChannel.turns, (event) => {
    assertAppFrame(event, origin);
    return turns.list;
  });
  ipcMain.handle(BrowserChannel.handOver, async (event, page: unknown) => {
    assertAppFrame(event, origin);
    if (!isPageGiven(page)) throw new Error("a hand-over names its pane, itself, who asks and why");
    if (turns.begin(page, views.address(page.pane), Date.now())) {
      agents.close();
      // Not the load itself: only until `handed` tells of this one, not of one that failed before.
      await views.renew(page.pane);
    }
    return turns.list;
  });
  ipcMain.handle(BrowserChannel.handedPage, (event, id: unknown) => {
    assertAppFrame(event, origin);
    return views.handed(paneId(id));
  });
  ipcMain.handle(BrowserChannel.giveBack, (event, id: unknown) => {
    assertAppFrame(event, origin);
    turns.end(paneId(id));
    views.givenBack(paneId(id));
    agents.reopen();
    return turns.list;
  });
  ipcMain.handle(BrowserChannel.wasGivenBack, (event, handover: unknown) => {
    assertAppFrame(event, origin);
    return typeof handover === "string" && turns.isOver(handover);
  });
  ipcMain.handle(BrowserChannel.snapshot, (event, id: unknown) => {
    assertAppFrame(event, origin);
    return views.snapshot(paneId(id));
  });
}
