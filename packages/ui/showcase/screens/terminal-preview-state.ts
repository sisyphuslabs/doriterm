import { BUILTIN_PALETTES, resolveTheme } from "../../src/index.ts";

/** The terminal colours of the theme on screen, so swatch values match the preview beside them. */
export function terminalColors(): {
  readonly ansi: readonly string[];
  readonly cursor: string;
  readonly selection: string;
} {
  const pinned = document.documentElement.dataset["theme"];
  const system = matchMedia("(prefers-color-scheme: dark)").matches ? BUILTIN_PALETTES.night : BUILTIN_PALETTES.day;
  const palette = Object.entries(BUILTIN_PALETTES).find(([name]) => name === pinned)?.[1] ?? system;
  const theme = resolveTheme(palette);
  return { ansi: theme.ansi, cursor: theme.roles.cursor, selection: theme.roles.selection };
}
