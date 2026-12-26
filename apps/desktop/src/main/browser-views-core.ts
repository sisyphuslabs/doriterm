import type { MenuItemConstructorOptions } from "electron";
import { browserContextMenuTemplate, type BrowserContextTarget } from "../config/context-menu.ts";
import {
  browsableUrl,
  chordKey,
  EDITING_SCRIPT,
  pageKeyStep,
  type BrowserBounds,
  type BrowserCommand,
  type BrowserFound,
  type BrowserState,
  type KeyChord,
} from "../shared/browser.ts";

/** Every browser pane shares one in-memory session, apart from the app's own: no app cookie, storage or preload. */
export const BROWSER_PARTITION = "doriterm-browser";

/** Only clipboard write is allowed in browser panes; camera, mic, geolocation, notifications and devices stay denied. */
export const isBrowserPermissionAllowed = (permission: string): boolean => permission === "clipboard-sanitized-write";

/**
 * Whether `input` involves AltGr (Ctrl+Alt on European layouts on Windows/Linux), which types characters like `@` or
 * `{` and must never be hijacked as an app shortcut.
 */
export const hasAltGraph = (input: { readonly key: string; readonly modifiers: readonly string[] }): boolean =>
  input.key === "AltGraph" || input.modifiers.some((mod) => mod.toLowerCase() === "altgraph");

/**
 * Browser-only page shortcuts that keep focus on the webpage (reload, back/forward, zoom, find next/prev). Non-browser
 * app shortcuts (pane switching, splitting, command palette) and bar-focusing keys (address, find) hand OS focus back
 * to the app window right away so subsequent keystrokes are never trapped in the webpage.
 */
export function keepsPageFocus(chord: KeyChord, platform: string): boolean {
  if (platform === "darwin") {
    if (!chord.meta || chord.control || chord.alt) return false;
    if (!chord.shift) {
      return (
        chord.code === "KeyR" ||
        chord.code === "BracketLeft" ||
        chord.code === "BracketRight" ||
        chord.code === "Equal" ||
        chord.code === "Minus" ||
        chord.code === "Digit0" ||
        chord.code === "KeyG"
      );
    }
    return chord.code === "KeyR" || chord.code === "Equal" || chord.code === "KeyG";
  }
  if (!chord.meta && !chord.alt && (chord.code === "F5" || (chord.code === "F3" && !chord.control))) {
    return true;
  }
  if (chord.alt && !chord.control && !chord.meta && !chord.shift) {
    return chord.code === "ArrowLeft" || chord.code === "ArrowRight";
  }
  if (chord.control && !chord.alt && !chord.meta) {
    if (!chord.shift) {
      return (
        chord.code === "KeyR" ||
        chord.code === "KeyG" ||
        chord.code === "Equal" ||
        chord.code === "Minus" ||
        chord.code === "Digit0"
      );
    }
    return chord.code === "KeyR" || chord.code === "Equal" || chord.code === "KeyG";
  }
  return false;
}

export interface BrowserSessionLike {
  setPermissionRequestHandler(
    handler: ((contents: unknown, permission: string, callback: (granted: boolean) => void) => void) | null,
  ): void;
  setPermissionCheckHandler(handler: ((contents: unknown, permission: string) => boolean) | null): void;
  setDevicePermissionHandler(handler: (() => boolean) | null): void;
}

export function lockBrowserSession(browsing: BrowserSessionLike): void {
  browsing.setPermissionRequestHandler((_contents, permission, callback) =>
    callback(isBrowserPermissionAllowed(permission)),
  );
  browsing.setPermissionCheckHandler((_contents, permission) => isBrowserPermissionAllowed(permission));
  browsing.setDevicePermissionHandler(() => false);
}

export interface BrowserInputEvent {
  readonly type: string;
  readonly key: string;
  readonly code: string;
  readonly control: boolean;
  readonly alt: boolean;
  readonly shift: boolean;
  readonly meta: boolean;
  readonly modifiers: string[];
}

export interface BrowserContentsLike {
  isDestroyed(): boolean;
  isFocused(): boolean;
  focus(): void;
  close(): void;
  loadURL(url: string): Promise<void>;
  reload(): void;
  reloadIgnoringCache(): void;
  stop(): void;
  cut(): void;
  copy(): void;
  paste(): void;
  selectAll(): void;
  setZoomFactor(factor: number): void;
  findInPage(text: string, options: { forward: boolean; findNext: boolean }): number;
  stopFindInPage(action: "keepSelection"): void;
  capturePage(): Promise<{ isEmpty(): boolean; toDataURL(): string }>;
  getURL(): string;
  getTitle(): string;
  isLoading(): boolean;
  readonly navigationHistory: {
    canGoBack(): boolean;
    canGoForward(): boolean;
    goBack(): void;
    goForward(): void;
  };
  executeJavaScript(code: string): Promise<unknown>;
  sendInputEvent(event: { type: "keyDown"; keyCode: string; modifiers: "meta"[] }): void;
  setWindowOpenHandler(handler: (details: { url: string }) => { action: "deny" }): void;
  on(event: "will-navigate", listener: (event: { preventDefault(): void }, url: string) => void): unknown;
  on(event: "will-redirect", listener: (event: { preventDefault(): void }, url: string) => void): unknown;
  on(event: "will-attach-webview", listener: (event: { preventDefault(): void }) => void): unknown;
  on(event: "will-prevent-unload", listener: (event: { preventDefault(): void }) => void): unknown;
  on(event: "did-navigate", listener: () => void): unknown;
  on(event: "did-navigate-in-page", listener: () => void): unknown;
  on(event: "did-finish-load", listener: () => void): unknown;
  on(event: "page-title-updated", listener: () => void): unknown;
  on(event: "did-start-loading", listener: () => void): unknown;
  on(event: "did-stop-loading", listener: () => void): unknown;
  on(event: "focus", listener: () => void): unknown;
  on(event: "input-event", listener: (event: unknown, input: { type: string }) => void): unknown;
  on(
    event: "found-in-page",
    listener: (event: unknown, result: { activeMatchOrdinal: number; matches: number }) => void,
  ): unknown;
  on(
    event: "before-input-event",
    listener: (event: { preventDefault(): void }, input: BrowserInputEvent) => void,
  ): unknown;
  on(event: "context-menu", listener: (event: unknown, params: BrowserContextTarget) => void): unknown;
  on(event: "render-process-gone", listener: (event: unknown, details: { reason: string }) => void): unknown;
  once(event: "destroyed", listener: () => void): unknown;
}

export interface BrowserViewLike<TContents extends BrowserContentsLike = BrowserContentsLike> {
  readonly webContents: TContents;
  setBounds(bounds: BrowserBounds): void;
  getBounds(): BrowserBounds;
}

export interface BrowserWindowLike<TView = unknown> {
  readonly webContents: {
    focus(): void;
    isDestroyed(): boolean;
  };
  readonly contentView: {
    readonly children: readonly unknown[];
    addChildView(view: TView): void;
    removeChildView(view: TView): void;
  };
}

export interface BrowserViewsRuntime<TWindow, TView> {
  readonly platform: string;
  readonly lockSession: () => void;
  readonly createView: () => TView;
  readonly popupMenu: (window: TWindow, template: MenuItemConstructorOptions[]) => void;
  readonly writeClipboard: (text: string) => void;
}

const lockNavigation = (event: { preventDefault(): void }, url: string): void => {
  if (browsableUrl(url) === null) event.preventDefault();
};

/** A page's own attempts to leave the web (file:, a custom scheme) are refused; a popup opens in the same pane. */
function hardenPage(contents: BrowserContentsLike): void {
  contents.on("will-navigate", lockNavigation);
  contents.on("will-redirect", lockNavigation);
  contents.on("will-attach-webview", (event) => event.preventDefault());
  contents.on("will-prevent-unload", (event) => event.preventDefault());
  contents.setWindowOpenHandler(({ url }) => {
    const target = browsableUrl(url);
    if (target !== null) void contents.loadURL(target);
    return { action: "deny" };
  });
}

/**
 * The window's browser panes: one view per pane id, laid over the box the page reports for that pane. A hidden pane
 * keeps its page; a closed one is destroyed. Each view's changes go to the page as BrowserState. A page can close itself
 * and takes its view with it: the pane then gets an empty one in its place, so it opens the next address typed.
 */
export class BrowserViewsCore<
  TWindow extends BrowserWindowLike<TView>,
  TView extends BrowserViewLike<TContents>,
  TContents extends BrowserContentsLike,
> {
  readonly #runtime: BrowserViewsRuntime<TWindow, TView>;
  readonly #views = new Map<string, TView>();
  /** The panes whose view is on the window; Electron takes one off by itself when its page goes. */
  readonly #shown = new Set<string>();
  readonly #window: () => TWindow | undefined;
  readonly #report: (state: BrowserState) => void;
  readonly #closed: (id: string) => void;
  readonly #focused: (id: string) => void;
  readonly #keyed: (id: string, chord: KeyChord) => void;
  readonly #driven: (id: string) => boolean;
  readonly #found: (id: string, found: BrowserFound) => void;
  /** A key handed back to a page whose text field holds the caret (`ask`), by pane: it passes once, untouched. */
  readonly #replay = new Map<string, string>();
  /** The keys the app binds to its own actions (`chordKey`): a page holding the keyboard hands them to the app. */
  #keys: ReadonlySet<string> = new Set();
  /** Each pane's page zoom (#3272), kept here so a page that navigates, or a view made after it, still takes it. */
  readonly #zoom = new Map<string, number>();
  /** Last valid browsable URL per pane so slow/failed loads never emit empty or chrome-error URLs. */
  readonly #lastUrl = new Map<string, string>();
  /** Consecutive crashes per pane since the last successful load, to avoid infinite auto-reload loops. */
  readonly #crashes = new Map<string, number>();
  #locked = false;

  constructor(
    runtime: BrowserViewsRuntime<TWindow, TView>,
    window: () => TWindow | undefined,
    report: (state: BrowserState) => void,
    closed: (id: string) => void = () => {},
    focused: (id: string) => void = () => {},
    keyed: (id: string, chord: KeyChord) => void = () => {},
    driven: (id: string) => boolean = () => false,
    found: (id: string, found: BrowserFound) => void = () => {},
  ) {
    this.#runtime = runtime;
    this.#window = window;
    this.#report = report;
    this.#closed = closed;
    this.#focused = focused;
    this.#keyed = keyed;
    this.#driven = driven;
    this.#found = found;
  }

  /** The keys the app's page binds to its own actions, as it last sent them. */
  setKeys(chords: readonly KeyChord[]): void {
    this.#keys = new Set(chords.map(chordKey));
  }

  /** Pane `id`'s page, for the agent gateway; never the app's own page. */
  contents(id: string): TContents | undefined {
    const contents = this.#views.get(id)?.webContents;
    return contents === undefined || contents.isDestroyed() ? undefined : contents;
  }

  show(id: string, url: string, bounds: BrowserBounds): void {
    const window = this.#window();
    if (window === undefined) return;
    let view = this.#views.get(id);
    if (view === undefined) {
      if (!this.#locked) this.#runtime.lockSession();
      this.#locked = true;
      const valid = browsableUrl(url);
      if (valid !== null) this.#lastUrl.set(id, valid);
      view = this.#create(id);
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

  /** Pane `id`'s page as shown now, as a PNG data URL; null when it has no view on the window or capture fails. */
  async snapshot(id: string): Promise<string | null> {
    const view = this.#views.get(id);
    const contents = this.contents(id);
    const window = this.#window();
    if (view === undefined || contents === undefined || !window?.contentView.children.includes(view)) return null;
    try {
      const image = await contents.capturePage();
      return image.isEmpty() ? null : image.toDataURL();
    } catch {
      return null;
    }
  }

  hide(id: string): void {
    this.#shown.delete(id);
    const view = this.#views.get(id);
    if (view === undefined) return;
    const contents = view.webContents;
    const focused = !contents.isDestroyed() && contents.isFocused();
    this.#window()?.contentView.removeChildView(view);
    if (focused) this.#focusWindow();
  }

  close(id: string): void {
    const contents = this.contents(id);
    this.#drop(id);
    this.#zoom.delete(id);
    this.#lastUrl.delete(id);
    this.#crashes.delete(id);
    contents?.close();
  }

  command(id: string, command: BrowserCommand): void {
    if (command.kind === "zoom") this.#zoom.set(id, command.factor);
    const contents = this.contents(id);
    if (contents === undefined) return;
    const history = contents.navigationHistory;
    if (command.kind === "navigate") {
      this.#crashes.delete(id);
      const valid = browsableUrl(command.url);
      if (valid !== null) this.#lastUrl.set(id, valid);
      void contents.loadURL(command.url);
    } else if (command.kind === "back" && history.canGoBack()) history.goBack();
    else if (command.kind === "forward" && history.canGoForward()) history.goForward();
    else if (command.kind === "reload") {
      this.#crashes.delete(id);
      contents.reload();
    } else if (command.kind === "hard-reload") {
      this.#crashes.delete(id);
      contents.reloadIgnoringCache();
    } else if (command.kind === "stop") contents.stop();
    else if (command.kind === "zoom") contents.setZoomFactor(command.factor);
    else if (command.kind === "find" && command.text !== "")
      contents.findInPage(command.text, { forward: command.forward, findNext: !command.next });
    else if (command.kind === "find" || command.kind === "find-stop") contents.stopFindInPage("keepSelection");
    else if (command.kind === "focus" && command.on === "page") contents.focus();
    // Only the focused pane's own keys ask this. On macOS `isFocused` is false whenever the window is not key, so it is
    // no guard: the app's page takes the keyboard back for the address or find field the pane's key asked for.
    else if (command.kind === "focus") this.#focusWindow();
  }

  /** Restores native OS keyboard focus to the app's main window when live. */
  #focusWindow(): void {
    const contents = this.#window()?.webContents;
    if (contents !== undefined && !contents.isDestroyed()) contents.focus();
  }

  /** Takes pane `id`'s view off the window and forgets it; what was granted on it ends. */
  #drop(id: string): void {
    this.hide(id);
    if (this.#views.has(id)) this.#closed(id);
    this.#views.delete(id);
  }

  /** The page of pane `id`'s `view` is gone though nobody closed the pane: an empty view takes its place. */
  #replace(id: string, view: TView): void {
    if (this.#views.get(id) !== view) return;
    const window = this.#window();
    const shown = this.#shown.has(id);
    this.#drop(id);
    if (window === undefined) return;
    const next = this.#create(id);
    next.setBounds(view.getBounds());
    if (shown) {
      window.contentView.addChildView(next);
      this.#shown.add(id);
    }
    this.#tell(id);
  }

  /** Closes every view, as the window that holds them goes. */
  closeAll(): void {
    for (const id of this.#views.keys()) this.close(id);
  }

  /** Reports pane `id`'s page as it is now, never emitting empty or chrome-error URLs. */
  #tell(id: string): void {
    const contents = this.contents(id);
    if (contents === undefined) return;
    const liveUrl = browsableUrl(contents.getURL());
    if (liveUrl !== null) this.#lastUrl.set(id, liveUrl);
    const url = liveUrl ?? this.#lastUrl.get(id);
    if (url === undefined) return;
    this.#report({
      id,
      url,
      title: contents.getTitle(),
      canGoBack: contents.navigationHistory.canGoBack(),
      canGoForward: contents.navigationHistory.canGoForward(),
      loading: contents.isLoading(),
    });
  }

  #create(id: string): TView {
    const view = this.#runtime.createView();
    const contents = view.webContents;
    hardenPage(contents);
    const report = (): void => this.#tell(id);
    // Chromium keeps zoom per site: a page of another site would show at its own, so the pane's is put back.
    const zoom = (): void => contents.setZoomFactor(this.#zoom.get(id) ?? 1);
    contents.on("did-navigate", zoom);
    zoom();
    contents.on("did-navigate", report);
    contents.on("did-navigate-in-page", report);
    contents.on("did-finish-load", () => {
      this.#crashes.delete(id);
      this.#tell(id);
    });
    contents.on("page-title-updated", report);
    contents.on("did-start-loading", report);
    contents.on("did-stop-loading", report);
    contents.on("context-menu", (_event, params) => {
      const window = this.#window();
      if (window === undefined) return;
      const history = contents.navigationHistory;
      const template = browserContextMenuTemplate(params, {
        canGoBack: history.canGoBack(),
        canGoForward: history.canGoForward(),
        cut: () => contents.cut(),
        copy: () => contents.copy(),
        paste: () => contents.paste(),
        selectAll: () => contents.selectAll(),
        copyLink: (url) => this.#runtime.writeClipboard(url),
        back: () => {
          if (history.canGoBack()) history.goBack();
        },
        forward: () => {
          if (history.canGoForward()) history.goForward();
        },
        reload: () => contents.reload(),
      });
      if (template.length > 0) this.#runtime.popupMenu(window, template);
    });
    contents.on("render-process-gone", (_event, details) => {
      if (this.#views.get(id) !== view || contents.isDestroyed()) return;
      if (details.reason === "clean-exit") return;
      const count = (this.#crashes.get(id) ?? 0) + 1;
      this.#crashes.set(id, count);
      if (count <= 1) {
        if (browsableUrl(contents.getURL()) !== null) contents.reload();
        else {
          const saved = this.#lastUrl.get(id);
          if (saved !== undefined) void contents.loadURL(saved);
        }
      }
      this.#tell(id);
    });
    contents.once("destroyed", () => this.#replace(id, view));
    // A press in a page that already holds the system focus (the app moved the pane focus by a key) fires no `focus`.
    contents.on("focus", () => this.#focused(id));
    contents.on("input-event", (_event, input) => {
      if (input.type === "mouseDown") this.#focused(id);
    });
    contents.on("found-in-page", (_event, result) =>
      this.#found(id, { active: result.activeMatchOrdinal, total: result.matches }),
    );
    // A key the app binds (a pane key, the palette, a browser key such as Cmd+L or F5) goes to the app before the page
    // sees it, as from any other pane (#3356, #3449). While an agent drives the page (#3207) nothing is handed over: a
    // key the agent sends never drives the app.
    contents.on("before-input-event", (event, input) => {
      if (input.type !== "keyDown" || this.#driven(id) || hasAltGraph(input)) return;
      const chord = { code: input.code, control: input.control, alt: input.alt, shift: input.shift, meta: input.meta };
      const key = chordKey(chord);
      if (this.#replay.get(id) === key) return void this.#replay.delete(id);
      const step = pageKeyStep(chord, this.#keys.has(key), contents.isLoading());
      if (step === "page") return;
      if (step === "stop") return void contents.stop();
      event.preventDefault();
      if (step === "app") {
        if (!keepsPageFocus(chord, this.#runtime.platform)) this.#focusWindow();
        return void this.#keyed(id, chord);
      }
      // Cmd+Left/Right move the caret in a text field and go back or forward elsewhere: the page says which.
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
