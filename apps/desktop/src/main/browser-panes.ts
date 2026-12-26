import type { BrowserWindow } from "electron";
import { BrowserChannel } from "../shared/browser.ts";
import { BrowserViews } from "./browser-views.ts";
import { PaneCdpGateway } from "./pane-cdp.ts";

/**
 * The window's browser panes (#3091), laid over the page, each one's changes and focus told to the page; and agents'
 * CDP to the panes they were granted (#3207), listening only while a grant exists.
 */
export function browserPanes(window: () => BrowserWindow | undefined): {
  readonly views: BrowserViews;
  readonly agents: PaneCdpGateway;
} {
  const views: BrowserViews = new BrowserViews(
    window,
    (state) => window()?.webContents.send(BrowserChannel.state, state),
    (id) => agents.revoke(id),
    (id) => window()?.webContents.send(BrowserChannel.focus, id),
    (id, chord) => window()?.webContents.send(BrowserChannel.key, id, chord),
    (id) => agents.granted(id),
    (id, found) => window()?.webContents.send(BrowserChannel.found, id, found),
  );
  const agents = new PaneCdpGateway(
    (id) => views.contents(id),
    (id) => window()?.webContents.send(BrowserChannel.revoked, id),
  );
  return { views, agents };
}
