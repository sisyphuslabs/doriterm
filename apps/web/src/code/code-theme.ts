import { createCSSVariablesTheme, registerCustomTheme, type FileOptions } from "@pierre/diffs";

/**
 * Pierre's renderer (@pierre/diffs) drawn in Doriterm's colours: one theme whose every colour is a CSS variable
 * (`--dt-code-*`), set in code-theme.css from the theme tokens the terminal uses, so day, night, Nord and every other
 * built-in theme colour code without a theme of their own, and a theme change recolours it without a render.
 * Import this only from a lazily loaded module (code-file.tsx, a diff pane): it pulls in Pierre and Shiki.
 */
export const CODE_THEME = "doriterm";

registerCustomTheme(
  CODE_THEME,
  () => Promise.resolve(createCSSVariablesTheme({ name: CODE_THEME, variablePrefix: "--dt-code-" })),
  "diffs",
);

/** The class whose element carries the `--dt-code-*` colours and the code font; wrap every Pierre component in it. */
export const CODE_CLASS = "dt-code";

/**
 * Options every Pierre component in Doriterm starts from: our theme, no header of Pierre's (the pane draws its own), and
 * Pierre's Highlights engine (WebAssembly), measured 40-100x faster than Shiki's JS engine on real files with more
 * distinct token kinds (#3195: TS 651 lines 1.1 vs 110 ms, Rust 1,609 lines 0.6 vs 40 ms, a 20k-line log 15 vs 632 ms).
 */
export const CODE_OPTIONS = {
  theme: CODE_THEME,
  preferredHighlighter: "highlights",
  disableFileHeader: true,
  overflow: "scroll",
} as const satisfies FileOptions<undefined, undefined>;
