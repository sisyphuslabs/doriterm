// Driving the native page views the desktop app lays over its browser panes, as the person does: by the window's view
// list, a press inside a page, and a key the page holds (#3330, #3356).
import type { ElectronApplication } from "@playwright/test";

const mac = process.platform === "darwin";

/** An attached view still counts before its first navigation commits (#4499). */
export const viewPath = (url: string): string => (url === "" ? "" : new URL(url).pathname);

/** The pages laid over the window, by path, sorted: a hidden view is off the window's content view. */
export const shownPaths = async (app: ElectronApplication): Promise<string[]> =>
  (
    await app.evaluate(({ BrowserWindow, WebContentsView }) =>
      (BrowserWindow.getAllWindows()[0]?.contentView.children ?? []).flatMap((view) =>
        view instanceof WebContentsView ? [view.webContents.getURL()] : [],
      ),
    )
  )
    .map(viewPath)
    .toSorted();

/** The view of the page at `path`, as the window lays it out; null while it is off the window. */
export const viewBounds = (app: ElectronApplication, path: string) =>
  app.evaluate(({ BrowserWindow, WebContentsView }, wanted) => {
    const view = BrowserWindow.getAllWindows()[0]?.contentView.children.find(
      (each) =>
        each instanceof WebContentsView && new URL(each.webContents.getURL() || "about:blank").pathname === wanted,
    );
    return view === undefined ? null : view.getBounds();
  }, path);

/**
 * A click inside the page at `path`, as the person makes it: the mouse press goes to the native view, and the system
 * gives that view the focus; the app's page sees neither.
 */
export const clickInside = (app: ElectronApplication, path: string): Promise<void> =>
  app.evaluate(({ BrowserWindow, WebContentsView }, wanted) => {
    const view = BrowserWindow.getAllWindows()[0]?.contentView.children.find(
      (each) =>
        each instanceof WebContentsView && new URL(each.webContents.getURL() || "about:blank").pathname === wanted,
    );
    if (!(view instanceof WebContentsView)) throw new Error(`no view shows ${wanted}`);
    const press = { x: 30, y: 30, button: "left", clickCount: 1 } as const;
    view.webContents.focus();
    view.webContents.sendInputEvent({ type: "mouseDown", ...press });
    view.webContents.sendInputEvent({ type: "mouseUp", ...press });
  }, path);

type Modifier = "control" | "alt" | "shift" | "meta";
type Shortcut = readonly [key: string, modifiers: readonly Modifier[]];

/**
 * A key pressed while the page at `path` holds the keyboard: it goes to the native view, as the person's key does, never
 * to the app's page. `key` is Electron's key code, `modifiers` its modifier names.
 */
export const pressInside = (app: ElectronApplication, path: string, [key, modifiers]: Shortcut): Promise<void> =>
  app.evaluate(
    ({ BrowserWindow, WebContentsView }, [wanted, keyCode, mods]) => {
      const view = BrowserWindow.getAllWindows()[0]?.contentView.children.find(
        (each) =>
          each instanceof WebContentsView && new URL(each.webContents.getURL() || "about:blank").pathname === wanted,
      );
      if (!(view instanceof WebContentsView)) throw new Error(`no view shows ${wanted}`);
      const held = [...mods];
      view.webContents.sendInputEvent({ type: "keyDown", keyCode, modifiers: held });
      view.webContents.sendInputEvent({ type: "keyUp", keyCode, modifiers: held });
    },
    [path, key, modifiers] as const,
  );

/** The app's pane keys and a browser's own keys (#3449) as Electron key codes and modifiers, pressed inside a page (#3356). */
export const INSIDE: Record<"right" | "close" | "split" | "zoom" | "closeTab" | "address" | "find", Shortcut> = mac
  ? {
      right: ["Right", ["meta", "alt"]],
      close: ["W", ["meta", "shift"]],
      split: ["D", ["meta"]],
      zoom: ["Enter", ["meta", "shift"]],
      closeTab: ["W", ["meta"]],
      address: ["L", ["meta"]],
      find: ["F", ["meta"]],
    }
  : {
      right: ["L", ["alt"]],
      close: ["X", ["control", "shift"]],
      split: ["O", ["control", "shift"]],
      zoom: ["Z", ["control", "shift"]],
      closeTab: ["W", ["control", "shift"]],
      address: ["L", ["control"]],
      find: ["F", ["control"]],
    };
