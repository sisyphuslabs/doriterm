import { expect, test } from "bun:test";
import {
  browserWindowOpen,
  MAX_POPUPS_PER_PANE,
  POPUP_WINDOW_BOUNDS,
  popupWindowOptions,
} from "../src/config/browser-popup.ts";
import { browsableUrl, isBrowserBounds, parseBrowserCommand } from "../src/shared/browser.ts";

test("only http and https pages load in a browser pane, never with credentials in the URL", () => {
  expect(browsableUrl("https://example.com/a")).toBe("https://example.com/a");
  expect(browsableUrl("http://localhost:5173")).toBe("http://localhost:5173/");
  for (const bad of ["file:///etc/passwd", "app://doriterm/", "javascript:alert(1)", "https://u:p@example.com/", 7]) {
    expect(browsableUrl(bad)).toBeNull();
  }
});

test("commands and boxes from the page are parsed, never trusted", () => {
  expect(parseBrowserCommand({ kind: "back" })).toEqual({ kind: "back" });
  expect(parseBrowserCommand({ kind: "navigate", url: "https://a.example" })).toEqual({
    kind: "navigate",
    url: "https://a.example/",
  });
  expect(parseBrowserCommand({ kind: "navigate", url: "file:///x" })).toBeNull();
  expect(parseBrowserCommand({ kind: "exec" })).toBeNull();
  expect(parseBrowserCommand({ kind: "zoom", factor: 1.5 })).toEqual({ kind: "zoom", factor: 1.5 });
  for (const factor of [0, 9, "2", Number.NaN]) expect(parseBrowserCommand({ kind: "zoom", factor })).toBeNull();
  expect(isBrowserBounds({ x: 0, y: 0, width: 10, height: 10 })).toBe(true);
  expect(isBrowserBounds({ x: 0, y: 0, width: -1, height: 10 })).toBe(false);
  expect(isBrowserBounds({ x: Number.NaN, y: 0, width: 1, height: 1 })).toBe(false);
});

test("browser pane window.open enforces visibility, gesture, popup cap, and scheme gates", () => {
  const base = {
    url: "https://accounts.example/oauth",
    disposition: "new-window",
    features: "width=500,height=640,popup",
    driven: false,
    shown: true,
    gesture: true,
    openPopups: 0,
  };
  expect(browserWindowOpen(base)).toEqual({ kind: "popup", width: 500, height: 640 });
  expect(browserWindowOpen({ ...base, url: "about:blank", features: "width=50,height=5000" })).toEqual({
    kind: "popup",
    width: POPUP_WINDOW_BOUNDS.minWidth,
    height: POPUP_WINDOW_BOUNDS.maxHeight,
  });
  expect(browserWindowOpen({ ...base, openPopups: MAX_POPUPS_PER_PANE - 1 })).toEqual({
    kind: "popup",
    width: 500,
    height: 640,
  });
  // Missing gesture, hidden pane, popup cap reached, or agent-driven panes must deny popup requests outright.
  expect(browserWindowOpen({ ...base, gesture: false })).toEqual({ kind: "deny" });
  expect(browserWindowOpen({ ...base, shown: false })).toEqual({ kind: "deny" });
  expect(browserWindowOpen({ ...base, openPopups: MAX_POPUPS_PER_PANE })).toEqual({ kind: "deny" });
  expect(browserWindowOpen({ ...base, driven: true })).toEqual({ kind: "deny" });
  expect(browserWindowOpen({ ...base, url: "about:blank", driven: true })).toEqual({ kind: "deny" });
  // Regular target=_blank links stay in the same pane even without popup gesture/cap gates.
  expect(
    browserWindowOpen({
      ...base,
      url: "https://docs.example/page",
      disposition: "foreground-tab",
      features: "",
      gesture: false,
      shown: false,
      openPopups: MAX_POPUPS_PER_PANE,
    }),
  ).toEqual({ kind: "navigate", url: "https://docs.example/page" });
  expect(
    browserWindowOpen({ ...base, url: "https://docs.example/page", disposition: "foreground-tab", driven: true }),
  ).toEqual({ kind: "navigate", url: "https://docs.example/page" });
  for (const bad of ["file:///etc/passwd", "app://doriface/", "javascript:alert(1)", "https://u:p@example.com/"]) {
    expect(browserWindowOpen({ ...base, url: bad })).toEqual({ kind: "deny" });
  }
});

test("popupWindowOptions explicitly pins chrome and sandboxed webPreferences", () => {
  const options = popupWindowOptions(500, 640, "doriterm-browser");
  expect(options).toEqual({
    width: 500,
    height: 640,
    minWidth: POPUP_WINDOW_BOUNDS.minWidth,
    maxWidth: POPUP_WINDOW_BOUNDS.maxWidth,
    minHeight: POPUP_WINDOW_BOUNDS.minHeight,
    maxHeight: POPUP_WINDOW_BOUNDS.maxHeight,
    show: true,
    frame: true,
    transparent: false,
    modal: false,
    alwaysOnTop: false,
    closable: true,
    movable: true,
    minimizable: true,
    maximizable: true,
    fullscreenable: false,
    skipTaskbar: false,
    opacity: 1,
    titleBarStyle: "default",
    autoHideMenuBar: true,
    enableLargerThanScreen: false,
    webPreferences: {
      partition: "doriterm-browser",
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      nodeIntegrationInSubFrames: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      experimentalFeatures: false,
      webviewTag: false,
      navigateOnDragDrop: false,
      safeDialogs: true,
    },
  });
});
