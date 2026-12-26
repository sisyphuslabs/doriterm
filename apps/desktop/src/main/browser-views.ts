import { clipboard, Menu, session, WebContentsView, type BrowserWindow, type WebContents } from "electron";
import type { BrowserFound, BrowserState, KeyChord } from "../shared/browser.ts";
import {
  BROWSER_PARTITION,
  BrowserViewsCore,
  lockBrowserSession,
  type BrowserViewsRuntime,
} from "./browser-views-core.ts";

/**
 * Whether `contents` is a browser pane's page: those keep to http(s) under their own guard (`hardenPage`), never to the
 * app origin that every other page is held to (#3221).
 */
export const isPanePage = (contents: WebContents): boolean =>
  contents.session === session.fromPartition(BROWSER_PARTITION);

const electronRuntime: BrowserViewsRuntime<BrowserWindow, WebContentsView> = {
  platform: process.platform,
  lockSession: () => lockBrowserSession(session.fromPartition(BROWSER_PARTITION)),
  createView: () =>
    new WebContentsView({
      webPreferences: {
        partition: BROWSER_PARTITION,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webviewTag: false,
        safeDialogs: true,
      },
    }),
  popupMenu: (window, template) => Menu.buildFromTemplate(template).popup({ window }),
  writeClipboard: (text) => clipboard.writeText(text),
};

/**
 * The window's browser panes: one view per pane id, laid over the box the page reports for that pane. A hidden pane
 * keeps its page; a closed one is destroyed. Each view's changes go to the page as BrowserState. A page can close itself
 * and takes its view with it: the pane then gets an empty one in its place, so it opens the next address typed.
 */
export class BrowserViews extends BrowserViewsCore<BrowserWindow, WebContentsView, WebContents> {
  /**
   * `closed` runs as a view is destroyed, so whatever was granted on it (#3207) ends with it. `focused` runs as a view's
   * page takes the focus: a click in it reaches no element of the app's page, so the pane is focused from here (#3331).
   */
  constructor(
    window: () => BrowserWindow | undefined,
    report: (state: BrowserState) => void,
    closed: (id: string) => void = () => {},
    focused: (id: string) => void = () => {},
    keyed: (id: string, chord: KeyChord) => void = () => {},
    driven: (id: string) => boolean = () => false,
    found: (id: string, found: BrowserFound) => void = () => {},
  ) {
    super(electronRuntime, window, report, closed, focused, keyed, driven, found);
  }
}
