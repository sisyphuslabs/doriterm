import { applyMotionTokens, REDUCED_MOTION_QUERY, STYLE_TOKENS, themeVariables } from "@doriface/ui";
import { useSyncExternalStore } from "react";
import { themeChoices } from "./choices.ts";
import {
  activePaletteKey,
  activeThemeId,
  parseAppearance,
  terminalThemeId,
  WINDOW_OPACITY,
  type Appearance,
} from "./stored.ts";
import { setDesktopWindowOpacity } from "../desktop/bridge.ts";
import { LocalDocStore } from "../storage/local-doc.ts";
import { effectiveMotion, motionVariables } from "./motion-style.ts";

export { themeChoices } from "./choices.ts";
export { activePaletteKey } from "./stored.ts";
export type { Appearance, AppearanceMode, Density, TerminalAppearance } from "./stored.ts";

const KEY = "doriface.appearance";
const DARK_QUERY = "(prefers-color-scheme: dark)";

/** The stored appearance; storage that refuses the read (site settings, a sandbox) or holds junk gives the defaults. */
function load(storage: Pick<Storage, "getItem">): Appearance {
  let stored: unknown;
  try {
    stored = JSON.parse(storage.getItem(KEY) ?? "null");
  } catch {
    stored = null;
  }
  return parseAppearance(stored);
}

const systemDark = (): boolean => matchMedia(DARK_QUERY).matches;
const systemReducesMotion = (): boolean => matchMedia(REDUCED_MOTION_QUERY).matches;

/**
 * Writes the theme on screen as variables onto <html>, so the UI and every terminal re-theme without a reload, and the
 * density as `data-ui-density`, which tokens.css turns into row heights, and the Animation style as `data-motion` (Off:
 * base.css stops travel as under Reduce Motion) with its durations for CSS and its tokens for scripts. The terminals' `--term-*` variables and their
 * `--term-scheme` come from the terminal's own theme, which is the dark pick while they stay dark under a light app.
 */
export function applyAppearance(
  appearance: Appearance,
  root: HTMLElement = document.documentElement,
  dark: boolean = systemDark(),
  reducesMotion: boolean = systemReducesMotion(),
): void {
  const motion = effectiveMotion(appearance.motion, reducesMotion);
  root.dataset["uiDensity"] = appearance.density;
  root.dataset["motion"] = motion;
  for (const name of Array.from(root.style)) if (name.startsWith("--")) root.style.removeProperty(name);
  for (const [name, value] of Object.entries(motionVariables(motion))) root.style.setProperty(name, value);
  applyMotionTokens(STYLE_TOKENS[motion]);
  root.style.removeProperty("color-scheme");
  const choices = themeChoices(appearance.custom);
  const choice = choices.get(activeThemeId(appearance, dark));
  if (choice === undefined) return;
  for (const [name, value] of Object.entries(themeVariables(choice.theme))) root.style.setProperty(`--${name}`, value);
  root.style.setProperty("color-scheme", choice.theme.light ? "light" : "dark");
  const terminal = choices.get(terminalThemeId(appearance, dark)) ?? choice;
  for (const [name, value] of Object.entries(themeVariables(terminal.theme)))
    if (name.startsWith("term-")) root.style.setProperty(`--${name}`, value);
  root.style.setProperty("--term-scheme", terminal.theme.light ? "light" : "dark");
  // Every theme-color meta (the page starts with one): the theme in view already accounts for the system scheme and the user's pick.
  for (const meta of root.ownerDocument.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]'))
    meta.content = choice.theme.roles.chrome;
}

class AppearanceStore extends LocalDocStore<Appearance> {
  constructor() {
    super(KEY, load);
    // Before any reader hears of a change, the page is painted with it.
    let opacity = this.value.windowOpacity;
    this.subscribe(() => {
      applyAppearance(this.value);
      if (this.value.windowOpacity === opacity) return;
      opacity = this.value.windowOpacity;
      setDesktopWindowOpacity(opacity ?? WINDOW_OPACITY.default);
    });
  }
}

export const appearanceStore = new AppearanceStore();

/**
 * Applies the stored appearance now and again whenever the system switches between light and dark or turns Reduce
 * Motion on or off, and gives the desktop shell the stored window opacity.
 */
export function startAppearance(): void {
  applyAppearance(appearanceStore.value);
  setDesktopWindowOpacity(appearanceStore.value.windowOpacity ?? WINDOW_OPACITY.default);
  for (const query of [DARK_QUERY, REDUCED_MOTION_QUERY])
    matchMedia(query).addEventListener("change", () => applyAppearance(appearanceStore.value));
}

export type AppearanceSource = Pick<AppearanceStore, "subscribe" | "value">;

export function useAppearance(): Appearance {
  return useSyncExternalStore(appearanceStore.subscribe, () => appearanceStore.value);
}

/**
 * The active terminal palette key for the current appearance and system scheme: only updates subscribers when the
 * active theme or its custom terminal palette changes, ignoring density and inactive-kind picks.
 */
export function useActiveAppearancePalette(dark: boolean, store: AppearanceSource = appearanceStore): string {
  return useSyncExternalStore(store.subscribe, () => activePaletteKey(store.value, dark));
}
