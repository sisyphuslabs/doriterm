import { session, WebContentsView, type BrowserWindow, type WebContents } from "electron";
import { browsableUrl, type BrowserBounds, type BrowserCommand, type BrowserState } from "../shared/browser.ts";

/** Every browser pane shares one in-memory session, apart from the app's own: no app cookie, storage or preload. */
const PARTITION = "doriterm-browser";

function lockBrowserSession(): void {
  const browsing = session.fromPartition(PARTITION);
  browsing.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  browsing.setPermissionCheckHandler(() => false);
  browsing.setDevicePermissionHandler(() => false);
}

/**
 * Whether `contents` is a browser pane's page: those keep to http(s) under their own guard (`hardenPage`), never to the
 * app origin that every other page is held to (#3221).
 */
export const isPanePage = (contents: WebContents): boolean => contents.session === session.fromPartition(PARTITION);

const lock = (event: { preventDefault(): void }, url: string): void => {
  if (browsableUrl(url) === null) event.preventDefault();
};

/** A page's own attempts to leave the web (file:, a custom scheme) are refused; a popup opens in the same pane. */
function hardenPage(contents: WebContents): void {
  contents.on("will-navigate", lock);
  contents.on("will-redirect", lock);
  contents.on("will-attach-webview", (event) => event.preventDefault());
  contents.setWindowOpenHandler(({ url }) => {
    const target = browsableUrl(url);
    if (target !== null) void contents.loadURL(target);
    return { action: "deny" };
  });
}

/**
 * The window's browser panes: one view per pane id, laid over the box the page reports for that pane. A hidden pane
 * keeps its page; a closed one is destroyed. Each view's changes go to the page as BrowserState.
 */
export class BrowserViews {
  readonly #views = new Map<string, WebContentsView>();
  readonly #window: () => BrowserWindow | undefined;
  readonly #report: (state: BrowserState) => void;
  readonly #closed: (id: string) => void;
  /** Each pane's page zoom (#3272), kept here so a page that navigates, or a view made after it, still takes it. */
  readonly #zoom = new Map<string, number>();
  #locked = false;

  /** `closed` runs as a view is destroyed, so whatever was granted on it (#3207) ends with it. */
  constructor(
    window: () => BrowserWindow | undefined,
    report: (state: BrowserState) => void,
    closed: (id: string) => void = () => {},
  ) {
    this.#window = window;
    this.#report = report;
    this.#closed = closed;
  }

  /** Pane `id`'s page, for the agent gateway; never the app's own page. */
  contents(id: string): WebContents | undefined {
    const contents = this.#views.get(id)?.webContents;
    return contents === undefined || contents.isDestroyed() ? undefined : contents;
  }

  show(id: string, url: string, bounds: BrowserBounds): void {
    const window = this.#window();
    if (window === undefined) return;
    let view = this.#views.get(id);
    if (view === undefined) {
      if (!this.#locked) lockBrowserSession();
      this.#locked = true;
      view = this.#create(id);
      void view.webContents.loadURL(url);
    }
    if (!window.contentView.children.includes(view)) window.contentView.addChildView(view);
    view.setBounds({
      x: Math.round(bounds.x),
      y: Math.round(bounds.y),
      width: Math.round(bounds.width),
      height: Math.round(bounds.height),
    });
  }

  /** Pane `id`'s page as shown now, as a PNG data URL; null when it has no view on the window to capture. */
  async snapshot(id: string): Promise<string | null> {
    const view = this.#views.get(id);
    const window = this.#window();
    if (view === undefined || window === undefined || !window.contentView.children.includes(view)) return null;
    if (view.webContents.isDestroyed()) return null;
    const image = await view.webContents.capturePage();
    return image.isEmpty() ? null : image.toDataURL();
  }

  hide(id: string): void {
    const view = this.#views.get(id);
    if (view !== undefined) this.#window()?.contentView.removeChildView(view);
  }

  close(id: string): void {
    const view = this.#views.get(id);
    if (view === undefined) return;
    this.hide(id);
    this.#closed(id);
    this.#views.delete(id);
    this.#zoom.delete(id);
    view.webContents.close();
  }

  command(id: string, command: BrowserCommand): void {
    if (command.kind === "zoom") this.#zoom.set(id, command.factor);
    const contents = this.#views.get(id)?.webContents;
    if (contents === undefined) return;
    const history = contents.navigationHistory;
    if (command.kind === "navigate") void contents.loadURL(command.url);
    else if (command.kind === "back" && history.canGoBack()) history.goBack();
    else if (command.kind === "forward" && history.canGoForward()) history.goForward();
    else if (command.kind === "reload") contents.reload();
    else if (command.kind === "stop") contents.stop();
    else if (command.kind === "zoom") contents.setZoomFactor(command.factor);
  }

  /** Closes every view, as the window that holds them goes. */
  closeAll(): void {
    for (const id of this.#views.keys()) this.close(id);
  }

  #create(id: string): WebContentsView {
    const view = new WebContentsView({
      webPreferences: {
        partition: PARTITION,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webviewTag: false,
        safeDialogs: true,
      },
    });
    const contents = view.webContents;
    hardenPage(contents);
    const report = (): void => {
      if (contents.isDestroyed()) return;
      this.#report({
        id,
        url: contents.getURL(),
        title: contents.getTitle(),
        canGoBack: contents.navigationHistory.canGoBack(),
        canGoForward: contents.navigationHistory.canGoForward(),
        loading: contents.isLoading(),
      });
    };
    // Chromium keeps zoom per site: a page of another site would show at its own, so the pane's is put back.
    const zoom = (): void => contents.setZoomFactor(this.#zoom.get(id) ?? 1);
    contents.on("did-navigate", zoom);
    zoom();
    contents.on("did-navigate", report);
    contents.on("did-navigate-in-page", report);
    contents.on("page-title-updated", report);
    contents.on("did-start-loading", report);
    contents.on("did-stop-loading", report);
    this.#views.set(id, view);
    return view;
  }
}
