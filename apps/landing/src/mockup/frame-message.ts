/** The landing names its pinned theme "light" or "dark"; the app's presets for those are Day and Night. */
const THEMES: Readonly<Record<string, string>> = { light: "day", dark: "night" };

/** Pins the mockup to the landing's theme, or lets it follow prefers-color-scheme (null or an unknown name). */
export function applyTheme(root: Pick<HTMLElement, "dataset">, choice: string | null): void {
  const theme = choice === null ? undefined : THEMES[choice];
  if (theme === undefined) delete root.dataset["theme"];
  else root.dataset["theme"] = theme;
}

/** Applies what the landing page posts a live mockup (main.js postTheme) to the mockup's root element. */
export function applyFrameMessage(root: Pick<HTMLElement, "dataset">, data: unknown): void {
  if (typeof data !== "object" || data === null) return;
  if ("paused" in data && typeof data.paused === "boolean") {
    if (data.paused) root.dataset["paused"] = "";
    else delete root.dataset["paused"];
  }
  if ("theme" in data) {
    const { theme } = data as { readonly theme: unknown };
    applyTheme(root, typeof theme === "string" ? theme : null);
  }
}
