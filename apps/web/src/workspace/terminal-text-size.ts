import { terminalConfigStore } from "../ghostty/config-store.ts";
import { single, withValues, withoutKey, type TerminalConfig } from "../ghostty/config.ts";
import { KEY_BY_NAME } from "../ghostty/keys.ts";

const FONT_STEP = 1;

/** Steps font-size within the schema's bounds; null resets it to the default. */
export function zoomedConfig(config: TerminalConfig, delta: number | null): TerminalConfig {
  if (delta === null) return withoutKey(config, "font-size");
  const kind = KEY_BY_NAME.get("font-size")?.kind;
  const [min, max] = kind?.type === "number" ? [kind.min, kind.max] : [1, 1000];
  const size = Math.min(max, Math.max(min, Number(single(config, "font-size")) + delta));
  return withValues(config, "font-size", [String(size)]);
}

/** The text-size actions and their steps; null resets the size to the default. */
export const FONT_DELTA: Readonly<Record<string, number | null>> = {
  "app.zoom_in": FONT_STEP,
  "app.zoom_out": -FONT_STEP,
  "app.zoom_reset": null,
};

/**
 * Steps the terminal text size, as Ghostty and herdr-app do, in the desktop app and a browser alike; false for any other
 * action. The window is never zoomed, so the chrome beside the macOS window buttons keeps its size (#388).
 */
export function stepTerminalFont(action: string): boolean {
  const delta = FONT_DELTA[action];
  if (delta === undefined) return false;
  void terminalConfigStore.update((current) => zoomedConfig(current, delta));
  return true;
}

export const isTextSize = (action: string): boolean => FONT_DELTA[action] !== undefined;
