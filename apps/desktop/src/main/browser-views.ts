import { session, WebContentsView, type BrowserWindow, type WebContents } from "electron";
import {
  browserWindowOpen,
  isBlankPopupUrl,
  MAX_POPUPS_PER_PANE,
  popupWindowOptions,
} from "../config/browser-popup.ts";
import {
  browsableUrl,
  chordKey,
  EDITING_SCRIPT,
  pageKeyStep,
  type BrowserBounds,
  type BrowserCommand,
  type BrowserFound,
  type BrowserState,
  type HandedPage,
  type KeyChord,
} from "../shared/browser.ts";

/** Every browser pane shares one in-memory session, apart from the app's own: no app cookie, storage or preload. */
const PARTITION = "doriterm-browser";

/** Chromium's code for a load that another one took the place of, as when a page goes on to the next at once. */
const ABORTED = -3;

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

/** Locks a popup window opened by a browser pane to http(s) and prevents nested popups. */
function hardenPopup(popup: BrowserWindow): void {
  const contents = popup.webContents;
  contents.on("will-navigate", lock);
  contents.on("will-redirect", lock);
  contents.on("will-attach-webview", (event) => event.preventDefault());
  contents.setWindowOpenHandler(({ url }) => {
    const target = browsableUrl(url);
    if (target !== null) void contents.loadURL(target);
    return { action: "deny" };
  });
}

interface PagePopupOptions {
  readonly driven: () => boolean;
  readonly shown: () => boolean;
  readonly openPopups: () => number;
  readonly takeGesture: () => boolean;
  readonly parent: () => BrowserWindow | undefined;
  readonly onPopup: (popup: BrowserWindow) => void;
}

/**
 * Keeps a browser pane's page on http(s): file: and custom schemes are refused, regular new-tab links load in the same
 * pane, and user-initiated popup windows (such as OAuth sign-in dialogs) open as hardened child windows with `opener`.
 */
function hardenPage(contents: WebContents, popups: PagePopupOptions): void {
  contents.on("will-navigate", lock);
  contents.on("will-redirect", lock);
  contents.on("will-attach-webview", (event) => event.preventDefault());
  contents.setWindowOpenHandler(({ url, disposition, features }) => {
    const driven = popups.driven();
    const shown = popups.shown();
    const openPopups = popups.openPopups();
    // Consume the main-process input gesture only when every other popup gate already passes.
    const gesture =
      disposition === "new-window" &&
      !driven &&
      shown &&
      openPopups < MAX_POPUPS_PER_PANE &&
      (browsableUrl(url) !== null || isBlankPopupUrl(url))
        ? popups.takeGesture()
        : false;
    const decision = browserWindowOpen({ url, disposition, features, driven, shown, gesture, openPopups });
    if (decision.kind === "navigate") {
      void contents.loadURL(decision.url);
      return { action: "deny" };
    }
    if (decision.kind === "deny") return { action: "deny" };
    return {
      action: "allow",
      overrideBrowserWindowOptions: popupWindowOptions(decision.width, decision.height, PARTITION, popups.parent()),
    };
  });
  contents.on("did-create-window", (popup) => {
    hardenPopup(popup);
    popups.onPopup(popup);
  });
}

/**
 * The window's browser panes: one view per pane id, laid over the box the page reports for that pane. A hidden pane
 * keeps its page; a closed one is destroyed. Each view's changes go to the page as BrowserState. A page can close itself
 * and takes its view with it: the pane then gets an empty one in its place, so it opens the next address typed.
 */
export class BrowserViews {
  readonly #views = new Map<string, WebContentsView>();
  /** The panes whose view is on the window; Electron takes one off by itself when its page goes. */
  readonly #shown = new Set<string>();
  readonly #window: () => BrowserWindow | undefined;
  readonly #report: (state: BrowserState) => void;
  readonly #closed: (id: string) => void;
  readonly #focused: (id: string) => void;
  readonly #keyed: (id: string, chord: KeyChord) => void;
  readonly #driven: (id: string) => boolean;
  readonly #found: (id: string, found: BrowserFound) => void;
  readonly #takeGesture: (contentsId: number) => boolean;
  /** A key handed back to a page whose text field holds the caret (`ask`), by pane: it passes once, untouched. */
  readonly #replay = new Map<string, string>();
  /** The keys the app binds to its own actions (`chordKey`): a page holding the keyboard hands them to the app. */
  #keys: ReadonlySet<string> = new Set();
  /** Each pane's page zoom (#3272), kept here so a page that navigates, or a view made after it, still takes it. */
  readonly #zoom = new Map<string, number>();
  /** The address each pane was last told to load: a page has none of its own until its site answers. */
  readonly #told = new Map<string, string>();
  #locked = false;
  /** The panes whose page the person has: the address it was loaded from, and how that went. */
  readonly #handed = new Map<string, { readonly url: string | null; readonly page: Promise<HandedPage> }>();
  /** Popup windows opened by each pane, closed whenever the pane closes, reloads anew, or is dropped. */
  readonly #popups = new Map<string, Set<BrowserWindow>>();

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
    takeGesture: (contentsId: number) => boolean = () => false,
  ) {
    this.#window = window;
    this.#report = report;
    this.#closed = closed;
    this.#focused = focused;
    this.#keyed = keyed;
    this.#driven = driven;
    this.#found = found;
    this.#takeGesture = takeGesture;
  }

  /** The keys the app's page binds to its own actions, as it last sent them. */
  setKeys(chords: readonly KeyChord[]): void {
    this.#keys = new Set(chords.map(chordKey));
  }

  /** Where pane `id`'s page is, or, before its site has answered at all, where it was told to go. */
  address(id: string): string | null {
    const url = this.contents(id)?.getURL() ?? "";
    return url === "" ? (this.#told.get(id) ?? null) : browsableUrl(url);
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
      this.#told.set(id, url);
      void view.webContents.loadURL(url);
    } else {
      // A view can outlive the page that last listened to it: a show still in flight from the page a reload replaced
      // makes it again after `closeAll`, and its page reports its title before the new page listens. Each show tells
      // the asking page where the view's page is, so its pane is named by it.
      this.#tell(id);
    }
    if (!window.contentView.children.includes(view)) window.contentView.addChildView(view);
    this.#shown.add(id);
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
    const contents = this.contents(id);
    const window = this.#window();
    if (view === undefined || contents === undefined || !window?.contentView.children.includes(view)) return null;
    const image = await contents.capturePage();
    return image.isEmpty() ? null : image.toDataURL();
  }

  /**
   * Closes pane `id`'s page and loads its address in a view of its own, for the person an agent handed it to (#5510):
   * nothing the old page started, registered or opened reaches the new one. Asked again it does nothing, except after a
   * load that failed. `handed` tells how the load went.
   */
  async renew(id: string): Promise<void> {
    const before = this.#handed.get(id);
    if (before !== undefined && (await before.page) !== "failed") return;
    if (this.#handed.get(id) !== before) return;
    const url = before?.url ?? this.address(id);
    const view = this.#fresh(id);
    this.#handed.set(id, { url, page: this.#emptied().then(() => this.#load(view, url)) });
  }

  /** Service workers and caches go: the site's own code would run what they hold. Cookies and stored data stay. */
  async #emptied(): Promise<void> {
    const browsing = session.fromPartition(PARTITION);
    await browsing.clearStorageData({ storages: ["serviceworkers", "cachestorage"] });
    await browsing.clearCache();
  }

  /** How the load for the person went, once it is known. */
  handed(id: string): Promise<HandedPage> {
    return this.#handed.get(id)?.page.catch((): HandedPage => "failed") ?? Promise.resolve("failed");
  }

  /** The person gave pane `id` back: close open popups and let the next hand-over load its page anew again. */
  givenBack(id: string): void {
    this.#closePopups(id);
    this.#handed.delete(id);
  }

  /** Closes every popup window opened by pane `id`, such as when an agent is granted control of the pane. */
  closePopups(id: string): void {
    this.#closePopups(id);
  }

  /** Closes pane `id`'s view for good and puts an empty one in its place. */
  #fresh(id: string): WebContentsView | undefined {
    const old = this.#views.get(id);
    if (old === undefined) return undefined;
    const shown = this.#shown.has(id);
    this.#closePopups(id);
    this.hide(id);
    this.#views.delete(id);
    // A page may ask to stay as it closes; this one is not asked.
    if (!old.webContents.isDestroyed()) old.webContents.close({ waitForBeforeUnload: false });
    const next = this.#create(id);
    next.setBounds(old.getBounds());
    if (shown) {
      this.#window()?.contentView.addChildView(next);
      this.#shown.add(id);
    }
    return next;
  }

  /** Loads `url` in `view`: ready once its document is there, whatever is still on its way into it. */
  async #load(view: WebContentsView | undefined, url: string | null): Promise<HandedPage> {
    if (url === null) return "blank";
    const contents = view?.webContents;
    if (contents === undefined || contents.isDestroyed()) return "failed";
    const document = Promise.withResolvers<HandedPage>();
    // A page that could not be loaded gets a document too, the browser's own, and says so before it.
    contents.on("did-fail-load", (_event, code, _reason, _url, isMainFrame) => {
      if (isMainFrame && code !== ABORTED) document.resolve("failed");
    });
    contents.on("dom-ready", () => document.resolve("ready"));
    // Its own end comes only when everything in the page is loaded; `document` has answered by then.
    contents.loadURL(url).catch(() => undefined);
    return document.promise;
  }

  hide(id: string): void {
    this.#shown.delete(id);
    const view = this.#views.get(id);
    if (view !== undefined) this.#window()?.contentView.removeChildView(view);
  }

  close(id: string): void {
    const contents = this.contents(id);
    this.#drop(id);
    this.#handed.delete(id);
    this.#told.delete(id);
    this.#zoom.delete(id);
    contents?.close();
  }

  command(id: string, command: BrowserCommand): void {
    if (command.kind === "zoom") this.#zoom.set(id, command.factor);
    const contents = this.contents(id);
    if (contents === undefined) return;
    const history = contents.navigationHistory;
    if (command.kind === "navigate") {
      this.#told.set(id, command.url);
      void contents.loadURL(command.url);
    } else if (command.kind === "back" && history.canGoBack()) history.goBack();
    else if (command.kind === "forward" && history.canGoForward()) history.goForward();
    else if (command.kind === "reload") contents.reload();
    else if (command.kind === "hard-reload") contents.reloadIgnoringCache();
    else if (command.kind === "stop") contents.stop();
    else if (command.kind === "zoom") contents.setZoomFactor(command.factor);
    else if (command.kind === "find" && command.text !== "")
      contents.findInPage(command.text, { forward: command.forward, findNext: !command.next });
    else if (command.kind === "find" || command.kind === "find-stop") contents.stopFindInPage("keepSelection");
    else if (command.kind === "focus" && command.on === "page") contents.focus();
    // Only the focused pane's own keys ask this. On macOS `isFocused` is false whenever the window is not key, so it is
    // no guard: the app's page takes the keyboard back for the address or find field the pane's key asked for.
    else if (command.kind === "focus") this.#window()?.webContents.focus();
  }

  /** Takes pane `id`'s view off the window and forgets it; what was granted on it ends. */
  #drop(id: string): void {
    this.#closePopups(id);
    this.hide(id);
    if (this.#views.has(id)) this.#closed(id);
    this.#views.delete(id);
  }

  #openPopupCount(id: string): number {
    const list = this.#popups.get(id);
    if (list === undefined) return 0;
    let count = 0;
    for (const popup of list) {
      if (!popup.isDestroyed()) count += 1;
    }
    return count;
  }

  #trackPopup(id: string, popup: BrowserWindow): void {
    let list = this.#popups.get(id);
    if (list === undefined) {
      list = new Set();
      this.#popups.set(id, list);
    }
    list.add(popup);
    popup.once("closed", () => {
      list.delete(popup);
      if (list.size === 0 && this.#popups.get(id) === list) this.#popups.delete(id);
    });
  }

  #closePopups(id: string): void {
    const list = this.#popups.get(id);
    if (list === undefined) return;
    this.#popups.delete(id);
    for (const popup of list) {
      if (!popup.isDestroyed()) popup.destroy();
    }
  }

  /** The page of pane `id`'s `view` is gone though nobody closed the pane: an empty view takes its place. */
  #replace(id: string, view: WebContentsView): void {
    if (this.#views.get(id) !== view) return;
    const window = this.#window();
    const shown = this.#shown.has(id);
    this.#drop(id);
    if (window === undefined) return;
    const next = this.#create(id);
    next.setBounds(view.getBounds());
    if (!shown) return;
    window.contentView.addChildView(next);
    this.#shown.add(id);
  }

  /** Closes every view, as the window that holds them goes. */
  closeAll(): void {
    for (const id of this.#views.keys()) this.close(id);
  }

  /** Reports pane `id`'s page as it is now. */
  #tell(id: string): void {
    const contents = this.contents(id);
    if (contents === undefined) return;
    this.#report({
      id,
      url: contents.getURL(),
      title: contents.getTitle(),
      canGoBack: contents.navigationHistory.canGoBack(),
      canGoForward: contents.navigationHistory.canGoForward(),
      loading: contents.isLoading(),
    });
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
    hardenPage(contents, {
      driven: () => this.#driven(id),
      shown: () => this.#shown.has(id),
      openPopups: () => this.#openPopupCount(id),
      takeGesture: () => this.#takeGesture(contents.id),
      parent: this.#window,
      onPopup: (popup) => this.#trackPopup(id, popup),
    });
    const report = (): void => this.#tell(id);
    // Chromium keeps zoom per site: a page of another site would show at its own, so the pane's is put back.
    const zoom = (): void => contents.setZoomFactor(this.#zoom.get(id) ?? 1);
    contents.on("did-navigate", zoom);
    zoom();
    contents.on("did-navigate", report);
    contents.on("did-navigate-in-page", report);
    contents.on("page-title-updated", report);
    contents.on("did-start-loading", report);
    contents.on("did-stop-loading", report);
    contents.once("destroyed", () => this.#replace(id, view));
    // A press in a page that already holds the system focus (the app moved the pane focus by a key) fires no `focus`.
    contents.on("focus", () => this.#focused(id));
    contents.on("input-event", (_event, input) => {
      if (input.type === "mouseDown") this.#focused(id);
    });
    contents.on("found-in-page", (_event, result) =>
      this.#found(id, { active: result.activeMatchOrdinal, total: result.matches }),
    );
    // A key the app binds (a pane key, the palette, a browser key such as ⌘L or F5) goes to the app before the page sees
    // it, as from any other pane (#3356, #3449). While an agent drives the page (#3207) nothing is handed over: a key the
    // agent sends never drives the app.
    contents.on("before-input-event", (event, input) => {
      if (input.type !== "keyDown" || this.#driven(id)) return;
      const chord = { code: input.code, control: input.control, alt: input.alt, shift: input.shift, meta: input.meta };
      const key = chordKey(chord);
      if (this.#replay.get(id) === key) return void this.#replay.delete(id);
      const step = pageKeyStep(chord, this.#keys.has(key), contents.isLoading());
      if (step === "page") return;
      if (step === "stop") return void contents.stop();
      event.preventDefault();
      if (step === "app") return void this.#keyed(id, chord);
      // ⌘←/→ move the caret in a text field and go back or forward elsewhere: the page says which.
      void contents.executeJavaScript(EDITING_SCRIPT).then(
        (editing: unknown) => {
          if (editing !== true) return this.#keyed(id, chord);
          this.#replay.set(id, key);
          return contents.sendInputEvent({
            type: "keyDown",
            keyCode: chord.code === "ArrowLeft" ? "Left" : "Right",
            modifiers: ["meta"],
          });
        },
        () => this.#keyed(id, chord),
      );
    });
    this.#views.set(id, view);
    return view;
  }
}
