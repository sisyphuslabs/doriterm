/** The diff pane's panel kind (CONTRACT.md PANEL_MODS.changes); props are ChangesState: `{ folder, path?, mode?, on? }`. */
export const CHANGES_MOD = "doriterm.changes";

/** Sent on window after a commit from the panel, so every open diff pane reads again. */
export const CHANGES_COMMITTED = "doriterm:changes-committed";
