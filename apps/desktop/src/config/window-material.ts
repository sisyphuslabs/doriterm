import type { DesktopPlatform } from "../shared/bridge.ts";

/**
 * The system material drawn behind the window (#3459 U7): macOS's sidebar vibrancy, or Windows 11's Mica. It shows only
 * where the page is see-through, which materialCss makes the workspace: its sidebar, tab bar, status bar and terminals.
 */
export type WindowMaterial = { readonly vibrancy: "sidebar" } | { readonly backgroundMaterial: "mica" };

/** Windows 11 22H2: the first build whose window manager draws a system backdrop (Mica) behind a window. */
export const MICA_MIN_BUILD = 22621;

export interface MaterialEnvironment {
  readonly platform: DesktopPlatform;
  /** `os.release()`: on Windows `10.0.<build>`. */
  readonly release: string;
  /** The system's Reduce transparency (macOS) or Transparency effects off (Windows). */
  readonly reduceTransparency: boolean;
  /** Windows high contrast. */
  readonly forcedColors: boolean;
}

const windowsBuild = (release: string): number | undefined => {
  const build = /^10\.0\.(\d+)/.exec(release)?.[1];
  return build === undefined ? undefined : Number(build);
};

/** The material this system draws behind the window, or none: Linux, Windows 10, and anyone who asked for solid surfaces. */
export function windowMaterial(env: MaterialEnvironment): WindowMaterial | undefined {
  if (env.reduceTransparency || env.forcedColors) return undefined;
  if (env.platform === "darwin") return { vibrancy: "sidebar" };
  if (env.platform !== "win32") return undefined;
  const build = windowsBuild(env.release);
  return build !== undefined && build >= MICA_MIN_BUILD ? { backgroundMaterial: "mica" } : undefined;
}

/** A window with a material paints nothing of its own: the material is its background until the page paints. */
export const TRANSPARENT_BACKGROUND = "#00000000";

/**
 * The slider value stored by Settings > Appearance. At 100 both schemes hide the material.
 */
export const WINDOW_OPACITY = { min: 20, max: 100, default: 100 } as const;

// The lowest light opacity that keeps muted text in every bundled light theme at 4.5:1 or more over a black backdrop
// (Ayu Light is the tightest). Scale the whole range instead of clamping the slider, so the low end still responds and
// the saved dark setting is never lost.
const LIGHT_MIN_OPACITY = 93;

/** An opacity the renderer asked for, or undefined when it is not a whole percent within the bounds. */
export function windowOpacity(candidate: unknown): number | undefined {
  return Number.isInteger(candidate) &&
    typeof candidate === "number" &&
    candidate >= WINDOW_OPACITY.min &&
    candidate <= WINDOW_OPACITY.max
    ? candidate
    : undefined;
}

/**
 * Lets the material through the workspace at one opacity everywhere. The shell's backdrop (desktop-shell.tsx,
 * data-window-backdrop), the canvas under it and the content column (data-window-content) turn see-through, and each
 * region of the window is tinted once with its own colour: the sidebar (data-window-material) with --sidebar, the tab
 * bar and status bar with --chrome, and the panes between them (main) with --term-bg. Nothing inside a region adds a
 * tint of its own, so no part of the window is more opaque than another: a terminal's pane and element are clear, and
 * its GPU frame leaves the default background unpainted (--term-bg-alpha); colours a program chose stay opaque. Pages
 * without the shell (Settings, sign-in) are untouched. At full opacity the material cannot show, so there is no sheet and
 * the workspace keeps its own opaque surfaces: the gaps between panes and an unfocused pane's card stay as they are (#4628).
 */
export function materialCss(opacity: number): string {
  if (opacity >= WINDOW_OPACITY.max) return "";
  const transparency = WINDOW_OPACITY.max - opacity;
  const lightTransparency = (transparency * (100 - LIGHT_MIN_OPACITY)) / (100 - WINDOW_OPACITY.min);
  const tint = (selector: string, color: string): string => {
    const mix = (clear: number) => `color-mix(in srgb, transparent ${clear}%, var(${color}))`;
    // Keep the original tint as a fallback. light-dark follows the app's resolved color-scheme,
    // including custom themes and live changes to the system appearance.
    return [
      `${selector} { background-color: color-mix(in srgb, var(${color}) ${opacity}%, transparent); }`,
      `${selector} { background-color: light-dark(${mix(lightTransparency)}, ${mix(transparency)}); }`,
    ].join(" ");
  };
  return [
    "html:has([data-window-backdrop]) { background: transparent; }",
    "[data-window-backdrop] { background-color: transparent; }",
    "[data-window-backdrop] { --term-bg-alpha: 0; }",
    "[data-window-content] { background-color: transparent; }",
    tint("[data-window-material]", "--sidebar"),
    tint("[data-window-backdrop] > .bg-chrome, [data-window-content] > .bg-chrome", "--chrome"),
    tint("[data-window-content] > main", "--term-bg"),
    // PaneFrame paints a card behind the terminal. Keep other pane kinds opaque.
    "[data-window-content] > main :is([data-pane-kind=terminal], [data-terminal-pane], [data-slot=terminal-viewport]) { background-color: transparent; }",
  ].join(" ");
}
