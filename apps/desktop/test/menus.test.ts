import { describe, expect, test } from "bun:test";
import { buildPairingUrl, hostIdOf } from "@doriface/crypto";
import type { MenuItemConstructorOptions } from "electron";
import { browserContextMenuTemplate, contextMenuTemplate } from "../src/config/context-menu.ts";
import { APP_ORIGIN } from "../src/config/origin.ts";
import { routeWindowOpen } from "../src/config/window-open.ts";
import { menuTemplate, type MenuOptions } from "../src/main/menu.ts";
import { acceleratorOf } from "../src/main/shell-menu.ts";

const roles = (items: readonly MenuItemConstructorOptions[]): string[] =>
  items.map((item) => item.role ?? item.type ?? item.label ?? "");

const submenuOf = (item: MenuItemConstructorOptions | undefined): MenuItemConstructorOptions[] =>
  Array.isArray(item?.submenu) ? item.submenu : [];

const noop = (): void => undefined;
const options = (platform: MenuOptions["platform"], more: Partial<MenuOptions> = {}): MenuOptions => ({
  platform,
  openExternal: noop,
  openSettings: noop,
  keys: new Map(),
  runAction: noop,
  ...more,
});

describe("menus", () => {
  const flags = { canCut: true, canCopy: false, canPaste: true };

  test("a text field gets native Cut, Copy, Paste and Select All; selected text gets Copy; elsewhere nothing", () => {
    const field = contextMenuTemplate({ isEditable: true, selectionText: "", editFlags: flags });
    expect(roles(field)).toEqual(["cut", "copy", "paste", "separator", "selectAll"]);
    expect(field.map((item) => item.enabled)).toEqual([true, false, true, undefined, undefined]);
    expect(roles(contextMenuTemplate({ isEditable: false, selectionText: "ls -la", editFlags: flags }))).toEqual([
      "copy",
    ]);
    expect(contextMenuTemplate({ isEditable: false, selectionText: " ", editFlags: flags })).toEqual([]);
  });

  test("browser pane context menu offers editing, copy link, and page navigation actions", () => {
    const calls: string[] = [];
    const actions = {
      canGoBack: true,
      canGoForward: false,
      cut: () => void calls.push("cut"),
      copy: () => void calls.push("copy"),
      paste: () => void calls.push("paste"),
      selectAll: () => void calls.push("selectAll"),
      copyLink: (url: string) => void calls.push(`link:${url}`),
      back: () => void calls.push("back"),
      forward: () => void calls.push("forward"),
      reload: () => void calls.push("reload"),
    };
    const editable = browserContextMenuTemplate(
      { isEditable: true, selectionText: "", linkURL: "https://example.com/a", editFlags: flags },
      actions,
    );
    expect(roles(editable)).toEqual([
      "Cut",
      "Copy",
      "Paste",
      "Select All",
      "Copy Link",
      "separator",
      "Back",
      "Forward",
      "Reload",
    ]);
    expect(editable.find((item) => item.label === "Back")?.enabled).toBe(true);
    expect(editable.find((item) => item.label === "Forward")?.enabled).toBe(false);
    editable.find((item) => item.label === "Copy Link")?.click?.(Object.create(null), undefined, Object.create(null));
    editable.find((item) => item.label === "Reload")?.click?.(Object.create(null), undefined, Object.create(null));
    expect(calls).toEqual(["link:https://example.com/a", "reload"]);

    const plain = browserContextMenuTemplate(
      { isEditable: false, selectionText: "", linkURL: "", editFlags: flags },
      actions,
    );
    expect(roles(plain)).toEqual(["Back", "Forward", "Reload"]);

    const selected = browserContextMenuTemplate(
      { isEditable: false, selectionText: "hello", linkURL: "", editFlags: flags },
      actions,
    );
    expect(roles(selected)).toEqual(["Copy", "separator", "Back", "Forward", "Reload"]);
  });

  test("the macOS app menu opens Settings, and the page's keymap owns its shortcut", () => {
    const opened: string[] = [];
    const menu = menuTemplate(options("darwin", { openSettings: () => opened.push("settings") }));
    expect(roles(menu)).toEqual(["appMenu", "File", "editMenu", "Shell", "View", "windowMenu", "help"]);
    const app = submenuOf(menu[0]);
    expect(roles(app)).toEqual([
      "about",
      "separator",
      "Settings…",
      "separator",
      "services",
      "separator",
      "hide",
      "hideOthers",
      "unhide",
      "separator",
      "quit",
    ]);
    const settings = app[2];
    expect(settings).toMatchObject({ accelerator: "CommandOrControl+,", registerAccelerator: false });
    settings?.click?.(Object.create(null), undefined, Object.create(null));
    expect(opened).toEqual(["settings"]);
  });

  test("macOS Close Window has no key, leaving Cmd+W and Cmd+Shift+W to the page, which closes tabs and panes with them", () => {
    const close = submenuOf(menuTemplate(options("darwin"))[1]).find((item) => item.label === "Close Window");
    expect(close?.accelerator).toBeUndefined();
    const closed: string[] = [];
    const window = { close: () => void closed.push("window") };
    close?.click?.(Object.create(null), Object.assign(Object.create(null), window), Object.create(null));
    expect(closed).toEqual(["window"]);
  });

  test("the Shell menu lists the pane and tab actions with the page's live shortcuts, and runs them in the page", () => {
    const ran: string[] = [];
    const keys = new Map([
      ["pane.split:right", "super+d"],
      ["pane.split:down", "super+shift+d"],
      ["pane.go:left", "super+alt+left"],
    ]);
    const shell = submenuOf(menuTemplate(options("darwin", { keys, runAction: (id) => ran.push(id) }))[3]);
    expect(roles(shell)).toEqual([
      "New Tab",
      "Open File",
      "Open Browser",
      "Rename Tab…",
      "separator",
      "Split Right",
      "Split Down",
      "separator",
      "Select Pane",
      "Swap Pane",
      "Resize Pane",
      "Equalize Panes",
      "Zoom Pane",
      "separator",
      "Close Pane",
      "Close Tab",
      "separator",
      "Select Space",
      "Previous Space",
      "Next Space",
      "New Space",
    ]);
    const labelled = (label: string) => shell.find((item) => item.label === label);
    expect(labelled("Split Right")).toMatchObject({ accelerator: "Command+D", registerAccelerator: false });
    expect(labelled("Split Down")).toMatchObject({ accelerator: "Command+Shift+D", registerAccelerator: false });
    expect(submenuOf(labelled("Select Pane"))[0]).toMatchObject({ label: "Left", accelerator: "Command+Option+Left" });
    expect(shell[0]?.accelerator).toBeUndefined();
    labelled("Split Down")?.click?.(Object.create(null), undefined, Object.create(null));
    expect(ran).toEqual(["pane.split:down"]);
  });

  test("Select Space lists the nine space chords with their live keys, and each runs its own space action", () => {
    const ran: string[] = [];
    const keys = new Map([
      ["space.select:1", "ctrl+1"],
      ["space.select:2", "ctrl+2"],
      ["space.prev", "alt+super+["],
      ["space.next", "alt+super+]"],
    ]);
    const shell = submenuOf(menuTemplate(options("darwin", { keys, runAction: (id) => ran.push(id) }))[3]);
    const select = shell.find((item) => item.label === "Select Space");
    expect(submenuOf(select).map((item) => item.label)).toEqual(["1", "2", "3", "4", "5", "6", "7", "8", "9"]);
    expect(submenuOf(select)[1]).toMatchObject({ accelerator: "Ctrl+2", registerAccelerator: false });
    // The page reports triggers normalized (trigger.ts), so the modifiers reach Electron in that order.
    expect(shell.find((item) => item.label === "Next Space")).toMatchObject({ accelerator: "Option+Command+]" });
    submenuOf(select)[1]?.click?.(Object.create(null), undefined, Object.create(null));
    shell.find((item) => item.label === "Previous Space")?.click?.(Object.create(null), undefined, Object.create(null));
    expect(ran).toEqual(["space.select:2", "space.prev"]);
  });

  test("a trigger becomes Electron's accelerator, and one Electron cannot name shows none", () => {
    expect(acceleratorOf("ctrl+shift+o", "linux")).toBe("Ctrl+Shift+O");
    expect(acceleratorOf("ctrl+alt+up", "win32")).toBe("Ctrl+Alt+Up");
    expect(acceleratorOf("super+ctrl+=", "darwin")).toBe("Command+Ctrl+=");
    expect(acceleratorOf("super+shift+enter", "darwin")).toBe("Command+Shift+Return");
    expect(acceleratorOf("ctrl+ä", "linux")).toBeUndefined();
  });

  test("Linux and Windows keep the standard roles, with the Shell menu after Edit", () => {
    expect(roles(menuTemplate(options("linux")))).toEqual([
      "fileMenu",
      "editMenu",
      "Shell",
      "View",
      "windowMenu",
      "help",
    ]);
  });

  test("View's text-size items run the page's terminal text-size actions and leave their keys to the page", () => {
    for (const platform of ["darwin", "linux", "win32"] as const) {
      const steps: string[] = [];
      const menu = menuTemplate(options(platform, { runAction: (action) => steps.push(action) }));
      const view = submenuOf(menu.find((item) => item.label === "View"));
      expect(roles(view)).toEqual([
        "Command Palette…",
        "separator",
        "Reload",
        "Force Reload",
        "toggleDevTools",
        "separator",
        "Default Text Size",
        "Bigger Text",
        "Smaller Text",
        "separator",
        "togglefullscreen",
      ]);
      // Cmd+R (Ctrl+R) reloads a focused browser pane, and Cmd+Shift+R renames the page's tab (#702), so neither takes an accelerator.
      const reloadItem = view.find((item) => item.label === "Reload");
      expect(reloadItem?.accelerator).toBeUndefined();
      let reloaded = 0;
      const reloadWin = { webContents: { reload: () => void (reloaded += 1) } };
      reloadItem?.click?.(Object.create(null), Object.assign(Object.create(null), reloadWin), Object.create(null));
      expect(reloaded).toBe(1);
      expect(view.find((item) => item.label === "Force Reload")?.accelerator).toBeUndefined();
      const zoomItems = view.filter((item) => item.id?.startsWith("font-size-"));
      expect(zoomItems.map((item) => [item.id, item.accelerator, item.registerAccelerator])).toEqual([
        ["font-size-reset", "CommandOrControl+0", false],
        ["font-size-increase", "CommandOrControl+Plus", false],
        ["font-size-decrease", "CommandOrControl+-", false],
      ]);
      for (const item of zoomItems) item.click?.(Object.create(null), undefined, Object.create(null));
      expect(steps).toEqual(["app.zoom_reset", "app.zoom_in", "app.zoom_out"]);
    }
  });

  test("View's Command Palette opens the page's palette and shows the page's palette shortcut without taking it", () => {
    for (const [platform, trigger, accelerator] of [
      ["darwin", "super+shift+p", "Command+Shift+P"],
      ["linux", "ctrl+shift+p", "Ctrl+Shift+P"],
    ] as const) {
      const ran: string[] = [];
      const keys = new Map([["app.palette", trigger]]);
      const menu = menuTemplate(options(platform, { keys, runAction: (action) => ran.push(action) }));
      const palette = submenuOf(menu.find((item) => item.label === "View"))[0];
      expect(palette).toMatchObject({ label: "Command Palette…", accelerator, registerAccelerator: false });
      palette?.click?.(Object.create(null), undefined, Object.create(null));
      expect(ran).toEqual(["app.palette"]);
    }
    // Before the page reports its keys, the item shows no shortcut rather than a guess.
    expect(submenuOf(menuTemplate(options("darwin"))[4])[0]?.accelerator).toBeUndefined();
  });
});

describe("window.open and new-window link clicks", () => {
  test("an app page navigates the one window to its path instead of opening another", () => {
    expect(routeWindowOpen("app://doriface/pair?x=1#h", APP_ORIGIN)).toEqual({ kind: "navigate", path: "/pair?x=1#h" });
    expect(routeWindowOpen("http://127.0.0.1:5173/settings", "http://127.0.0.1:5173")).toEqual({
      kind: "navigate",
      path: "/settings",
    });
  });

  test("an allowlisted link goes to the browser and anything else goes nowhere", () => {
    expect(routeWindowOpen("https://github.com/sisyphuslabs/doriterm#readme", APP_ORIGIN)).toEqual({
      kind: "browser",
      url: "https://github.com/sisyphuslabs/doriterm#readme",
    });
    for (const url of ["https://example.com/", "app://evil/", "file:///etc/passwd", "javascript:alert(1)", "x"]) {
      expect(routeWindowOpen(url, APP_ORIGIN)).toEqual({ kind: "none" });
    }
  });

  test("the web app's pairing link pairs in the app, and a lookalike of it does not", () => {
    const signPub = new Uint8Array(32).map((_, index) => (index * 37 + 11) % 256);
    const link = buildPairingUrl({
      webOrigin: "https://app.doriterm.com",
      hostId: hostIdOf(signPub),
      noiseStaticPub: new Uint8Array(32).map((_, index) => (index * 53 + 7) % 256),
      signPub,
      linkSecret: new Uint8Array(32).fill(7),
      relayUrl: "wss://relay.invalid",
    });
    expect(routeWindowOpen(link, APP_ORIGIN)).toEqual({ kind: "pair", fragment: link.slice(link.indexOf("#")) });
    expect(routeWindowOpen(link.replace("app.doriterm.com", "x.app.doriterm.com"), APP_ORIGIN)).toEqual({
      kind: "none",
    });
    const fromOldHost = link.replace("app.doriterm.com", "doriface.omo.dev");
    expect(routeWindowOpen(fromOldHost, APP_ORIGIN)).toEqual({
      kind: "pair",
      fragment: fromOldHost.slice(fromOldHost.indexOf("#")),
    });
  });
});
