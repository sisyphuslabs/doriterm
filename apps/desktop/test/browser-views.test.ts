import { describe, expect, test } from "bun:test";
import type { MenuItemConstructorOptions } from "electron";
import {
  BrowserViewsCore,
  hasAltGraph,
  isBrowserPermissionAllowed,
  keepsPageFocus,
  lockBrowserSession,
  type BrowserContentsLike,
  type BrowserInputEvent,
  type BrowserSessionLike,
  type BrowserViewLike,
  type BrowserViewsRuntime,
  type BrowserWindowLike,
} from "../src/main/browser-views-core.ts";
import type { BrowserBounds, BrowserState, KeyChord } from "../src/shared/browser.ts";

class FakeContents implements BrowserContentsLike {
  readonly listeners = new Map<string, ((...args: never[]) => void)[]>();
  url = "";
  title = "";
  loading = false;
  destroyed = false;
  focused = false;
  canGoBack = false;
  canGoForward = false;
  loadedUrls: string[] = [];
  reloads = 0;
  hardReloads = 0;
  stops = 0;
  cuts = 0;
  copies = 0;
  pastes = 0;
  selectAlls = 0;
  goesBack = 0;
  goesForward = 0;
  captureError: Error | null = null;
  captureDataUrl = "data:image/png;base64,abc";

  readonly navigationHistory = {
    canGoBack: () => this.canGoBack,
    canGoForward: () => this.canGoForward,
    goBack: () => void (this.goesBack += 1),
    goForward: () => void (this.goesForward += 1),
  };

  isDestroyed = (): boolean => this.destroyed;
  isFocused = (): boolean => this.focused;
  focus = (): void => {
    this.focused = true;
  };
  close = (): void => {
    this.destroyed = true;
    this.emit("destroyed");
  };
  loadURL = async (url: string): Promise<void> => {
    this.loadedUrls.push(url);
  };
  reload = (): void => {
    this.reloads += 1;
  };
  reloadIgnoringCache = (): void => {
    this.hardReloads += 1;
  };
  stop = (): void => {
    this.stops += 1;
  };
  cut = (): void => {
    this.cuts += 1;
  };
  copy = (): void => {
    this.copies += 1;
  };
  paste = (): void => {
    this.pastes += 1;
  };
  selectAll = (): void => {
    this.selectAlls += 1;
  };
  setZoomFactor = (): void => {};
  findInPage = (): number => 1;
  stopFindInPage = (): void => {};
  capturePage = async (): Promise<{ isEmpty(): boolean; toDataURL(): string }> => {
    if (this.captureError !== null) throw this.captureError;
    return { isEmpty: () => false, toDataURL: () => this.captureDataUrl };
  };
  getURL = (): string => this.url;
  getTitle = (): string => this.title;
  isLoading = (): boolean => this.loading;
  executeJavaScript = async (): Promise<unknown> => false;
  sendInputEvent = (): void => {};
  setWindowOpenHandler = (): void => {};

  on(event: string, listener: (...args: never[]) => void): this {
    const list = this.listeners.get(event) ?? [];
    list.push(listener);
    this.listeners.set(event, list);
    return this;
  }

  once(event: string, listener: (...args: never[]) => void): this {
    const wrapped = (...args: never[]): void => {
      const list = this.listeners.get(event);
      if (list !== undefined) {
        const idx = list.indexOf(wrapped);
        if (idx >= 0) list.splice(idx, 1);
      }
      listener(...args);
    };
    return this.on(event, wrapped);
  }

  emit(event: string, ...args: unknown[]): void {
    const snapshot = (this.listeners.get(event) ?? []).slice();
    for (const listener of snapshot) {
      (listener as (...xs: unknown[]) => void)(...args);
    }
  }
}

class FakeView implements BrowserViewLike<FakeContents> {
  readonly webContents = new FakeContents();
  bounds: BrowserBounds = { x: 0, y: 0, width: 0, height: 0 };
  setBounds(bounds: BrowserBounds): void {
    this.bounds = bounds;
  }
  getBounds(): BrowserBounds {
    return this.bounds;
  }
}

function harness(platform = "darwin") {
  let windowFocuses = 0;
  const children: FakeView[] = [];
  const win: BrowserWindowLike<FakeView> = {
    webContents: {
      focus: () => void (windowFocuses += 1),
      isDestroyed: () => false,
    },
    contentView: {
      children,
      addChildView: (view) => {
        if (!children.includes(view)) children.push(view);
      },
      removeChildView: (view) => {
        const idx = children.indexOf(view);
        if (idx >= 0) children.splice(idx, 1);
      },
    },
  };
  const created: FakeView[] = [];
  const menus: MenuItemConstructorOptions[][] = [];
  const copied: string[] = [];
  const states: BrowserState[] = [];
  const keyed: { id: string; chord: KeyChord }[] = [];
  let permRequest: ((contents: unknown, permission: string, callback: (granted: boolean) => void) => void) | null =
    null;
  let permCheck: ((contents: unknown, permission: string) => boolean) | null = null;
  let devicePerm: (() => boolean) | null = null;
  const fakeSession: BrowserSessionLike = {
    setPermissionRequestHandler: (handler) => {
      permRequest = handler;
    },
    setPermissionCheckHandler: (handler) => {
      permCheck = handler;
    },
    setDevicePermissionHandler: (handler) => {
      devicePerm = handler;
    },
  };
  const runtime: BrowserViewsRuntime<BrowserWindowLike<FakeView>, FakeView> = {
    platform,
    lockSession: () => lockBrowserSession(fakeSession),
    createView: () => {
      const view = new FakeView();
      created.push(view);
      return view;
    },
    popupMenu: (_window, template) => void menus.push(template),
    writeClipboard: (text) => void copied.push(text),
  };
  const views = new BrowserViewsCore(
    runtime,
    () => win,
    (state) => void states.push(state),
    () => {},
    () => {},
    (id, chord) => void keyed.push({ id, chord }),
  );
  return {
    views,
    created,
    menus,
    copied,
    states,
    keyed,
    windowFocuses: () => windowFocuses,
    checkPermission: (permission: string): { requested: boolean; checked: boolean; device: boolean } => {
      let requested = false;
      permRequest?.(null, permission, (granted) => {
        requested = granted;
      });
      return {
        requested,
        checked: permCheck?.(null, permission) ?? false,
        device: devicePerm?.() ?? false,
      };
    },
  };
}

const BOX: BrowserBounds = { x: 10, y: 20, width: 640, height: 480 };

const inputEvent = (overrides: Partial<BrowserInputEvent>): BrowserInputEvent => ({
  type: "keyDown",
  key: "",
  code: "KeyD",
  control: false,
  alt: false,
  shift: false,
  meta: false,
  modifiers: [],
  ...overrides,
});

const firstView = (created: readonly FakeView[]): FakeView => {
  const view = created[0];
  if (view === undefined) throw new Error("expected a created view");
  return view;
};

describe("BrowserViewsCore", () => {
  test("restores main window OS focus on non-browser app shortcuts and focused hide, but keeps page focus on Cmd+R", () => {
    const h = harness("darwin");
    h.views.setKeys([
      { code: "KeyD", control: false, alt: false, shift: false, meta: true },
      { code: "ArrowLeft", control: false, alt: true, shift: false, meta: true },
      { code: "KeyR", control: false, alt: false, shift: false, meta: true },
    ]);
    h.views.show("p1", "https://example.com/", BOX);
    const view = firstView(h.created);
    view.webContents.focused = true;

    let prevented = false;
    view.webContents.emit(
      "before-input-event",
      { preventDefault: () => void (prevented = true) },
      inputEvent({ code: "KeyD", meta: true }),
    );
    expect(prevented).toBe(true);
    expect(h.windowFocuses()).toBe(1);
    expect(h.keyed).toHaveLength(1);

    // Cmd+R keeps focus on the webpage while still forwarding the browser key.
    view.webContents.emit("before-input-event", { preventDefault: () => {} }, inputEvent({ code: "KeyR", meta: true }));
    expect(h.windowFocuses()).toBe(1);
    expect(h.keyed).toHaveLength(2);

    // Hiding a focused view restores focus to the main window.
    view.webContents.focused = true;
    h.views.hide("p1");
    expect(h.windowFocuses()).toBe(2);

    // Hiding an unfocused view does not steal focus.
    h.views.show("p1", "https://example.com/", BOX);
    view.webContents.focused = false;
    h.views.hide("p1");
    expect(h.windowFocuses()).toBe(2);
  });

  test("ignores AltGraph input events so European keyboards can type characters", () => {
    const h = harness("linux");
    h.views.setKeys([{ code: "Digit2", control: true, alt: true, shift: false, meta: false }]);
    h.views.show("p1", "https://example.com/", BOX);
    const view = firstView(h.created);

    let prevented = false;
    view.webContents.emit(
      "before-input-event",
      { preventDefault: () => void (prevented = true) },
      inputEvent({ code: "Digit2", key: "@", control: true, alt: true, modifiers: ["altgraph"] }),
    );
    expect(prevented).toBe(false);
    expect(h.keyed).toHaveLength(0);
    expect(hasAltGraph({ key: "AltGraph", modifiers: [] })).toBe(true);
    expect(hasAltGraph({ key: "@", modifiers: ["Control", "AltGraph"] })).toBe(true);
    expect(hasAltGraph({ key: "d", modifiers: ["Meta"] })).toBe(false);
    expect(keepsPageFocus({ code: "KeyR", control: false, alt: false, shift: false, meta: true }, "darwin")).toBe(true);
    expect(keepsPageFocus({ code: "KeyD", control: false, alt: false, shift: false, meta: true }, "darwin")).toBe(
      false,
    );
  });

  test("never emits empty or chrome-error URLs on slow or failed initial loads, and guards capturePage", async () => {
    const h = harness("darwin");
    h.views.show("p1", "https://example.com/docs", BOX);
    const view = firstView(h.created);

    // Slow initial load: getURL() is still "" when did-start-loading fires.
    view.webContents.url = "";
    view.webContents.loading = true;
    view.webContents.emit("did-start-loading");
    expect(h.states.at(-1)?.url).toBe("https://example.com/docs");

    // Failed load: Chromium navigates to chrome-error://chromewebdata/.
    view.webContents.url = "chrome-error://chromewebdata/";
    view.webContents.loading = false;
    view.webContents.emit("did-stop-loading");
    expect(h.states.at(-1)?.url).toBe("https://example.com/docs");

    // Successful navigation updates last valid URL.
    view.webContents.url = "https://example.com/next";
    view.webContents.emit("did-navigate");
    expect(h.states.at(-1)?.url).toBe("https://example.com/next");

    // capturePage error returns null instead of rejecting.
    view.webContents.captureError = new Error("surface not ready");
    expect(await h.views.snapshot("p1")).toBeNull();
  });

  test("locks browser session to allow only clipboard-sanitized-write", () => {
    const h = harness("darwin");
    h.views.show("p1", "https://example.com/", BOX);
    expect(isBrowserPermissionAllowed("clipboard-sanitized-write")).toBe(true);
    expect(h.checkPermission("clipboard-sanitized-write")).toEqual({
      requested: true,
      checked: true,
      device: false,
    });
    for (const denied of ["clipboard-read", "media", "geolocation", "notifications", "midi"]) {
      expect(h.checkPermission(denied)).toEqual({
        requested: false,
        checked: false,
        device: false,
      });
    }
  });

  test("wires will-prevent-unload, context-menu, render-process-gone recovery, and #replace state reporting", () => {
    const h = harness("darwin");
    h.views.show("p1", "https://example.com/app", BOX);
    const view = firstView(h.created);
    view.webContents.url = "https://example.com/app";
    view.webContents.canGoBack = true;

    // will-prevent-unload allows navigation/reload/close cleanly.
    let unloadAllowed = false;
    view.webContents.emit("will-prevent-unload", { preventDefault: () => void (unloadAllowed = true) });
    expect(unloadAllowed).toBe(true);

    // context-menu builds and invokes Copy Link & Reload.
    view.webContents.emit(
      "context-menu",
      {},
      {
        isEditable: true,
        selectionText: "hi",
        linkURL: "https://example.com/link",
        editFlags: { canCut: true, canCopy: true, canPaste: true },
      },
    );
    expect(h.menus).toHaveLength(1);
    h.menus[0]
      ?.find((item) => item.label === "Copy Link")
      ?.click?.(Object.create(null), undefined, Object.create(null));
    expect(h.copied).toEqual(["https://example.com/link"]);

    // render-process-gone ignores clean-exit, recovers once on crash, guards against infinite loop, resets on finish.
    view.webContents.emit("render-process-gone", {}, { reason: "clean-exit" });
    expect(view.webContents.reloads).toBe(0);
    view.webContents.emit("render-process-gone", {}, { reason: "crashed" });
    expect(view.webContents.reloads).toBe(1);
    view.webContents.emit("render-process-gone", {}, { reason: "crashed" });
    expect(view.webContents.reloads).toBe(1);
    view.webContents.emit("did-finish-load");
    view.webContents.emit("render-process-gone", {}, { reason: "oom" });
    expect(view.webContents.reloads).toBe(2);

    // Self-closing page triggers #replace which reports updated state via #tell(id).
    const beforeReplace = h.states.length;
    view.webContents.emit("destroyed");
    expect(h.created).toHaveLength(2);
    expect(h.states.length).toBeGreaterThan(beforeReplace);
    expect(h.states.at(-1)?.url).toBe("https://example.com/app");
    expect(h.states.at(-1)?.canGoBack).toBe(false);
  });
});
