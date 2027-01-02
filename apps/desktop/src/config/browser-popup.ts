import type { BrowserWindow, BrowserWindowConstructorOptions } from "electron";
import { browsableUrl } from "../shared/browser.ts";

/** What a browser pane's `window.open` or target=_blank link becomes. */
export type BrowserWindowOpenDecision =
  | { readonly kind: "popup"; readonly width: number; readonly height: number }
  | { readonly kind: "navigate"; readonly url: string }
  | { readonly kind: "deny" };

export interface BrowserWindowOpenInput {
  readonly url: string;
  readonly disposition: string;
  readonly features: string;
  readonly driven: boolean;
  readonly shown: boolean;
  readonly gesture: boolean;
  readonly openPopups: number;
}

/** Maximum number of concurrent popup windows one browser pane may keep open at once. */
export const MAX_POPUPS_PER_PANE = 2;

export const POPUP_WINDOW_BOUNDS = {
  defaultWidth: 520,
  defaultHeight: 680,
  minWidth: 360,
  maxWidth: 1200,
  minHeight: 400,
  maxHeight: 900,
} as const;

function parseDimension(
  features: string,
  name: "width" | "height",
  fallback: number,
  min: number,
  max: number,
): number {
  const match = new RegExp(`(?:^|[,\\s])${name}\\s*=\\s*(\\d+)(?=$|[,\\s])`, "i").exec(features);
  if (match === null) return fallback;
  const parsed = Number(match[1]);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, Math.round(parsed)));
}

export const isBlankPopupUrl = (url: string): boolean => url === "" || url === "about:blank";

/**
 * Allows popup windows (`disposition === "new-window"`, e.g. OAuth sign-in dialogs using `window.opener`) only when
 * a person is viewing the pane (`shown && !driven`), the main process saw a recent user gesture (`gesture`), the pane
 * is below {@link MAX_POPUPS_PER_PANE}, and the URL is http(s) or `about:blank`. Blocked popup requests are denied
 * outright so hidden, scripted, or agent-driven popups never hijack the pane; regular new-tab links stay in the pane.
 */
export function browserWindowOpen(input: BrowserWindowOpenInput): BrowserWindowOpenDecision {
  const target = browsableUrl(input.url);
  if (input.disposition === "new-window") {
    if (
      !input.driven &&
      input.shown &&
      input.gesture &&
      input.openPopups < MAX_POPUPS_PER_PANE &&
      (target !== null || isBlankPopupUrl(input.url))
    ) {
      return {
        kind: "popup",
        width: parseDimension(
          input.features,
          "width",
          POPUP_WINDOW_BOUNDS.defaultWidth,
          POPUP_WINDOW_BOUNDS.minWidth,
          POPUP_WINDOW_BOUNDS.maxWidth,
        ),
        height: parseDimension(
          input.features,
          "height",
          POPUP_WINDOW_BOUNDS.defaultHeight,
          POPUP_WINDOW_BOUNDS.minHeight,
          POPUP_WINDOW_BOUNDS.maxHeight,
        ),
      };
    }
    return { kind: "deny" };
  }
  return target === null ? { kind: "deny" } : { kind: "navigate", url: target };
}

/**
 * Explicitly pinned BrowserWindow options for browser-pane popups so page-supplied `window.open` features can only
 * influence the clamped width and height, and webPreferences match the app's sandboxed baseline.
 */
export function popupWindowOptions(
  width: number,
  height: number,
  partition: string,
  parent?: BrowserWindow,
): BrowserWindowConstructorOptions {
  return {
    ...(parent === undefined ? {} : { parent }),
    width,
    height,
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
      partition,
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
  };
}
