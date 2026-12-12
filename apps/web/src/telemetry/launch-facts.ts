/** `omo.display_mode`: where this app runs, which decides whether it shares its storage with a browser tab. */
export type DisplayMode = "browser_tab" | "installed_app" | "desktop_shell" | "native_shell";

/** `omo.start_state`: how this app found its own storage as it started. */
export type StartState = "configured" | "fresh" | "storage_cleared";

export interface DisplayFacts {
  readonly desktop: boolean;
  readonly native: boolean;
  readonly installed: boolean;
}

export function displayModeOf(facts: DisplayFacts): DisplayMode {
  if (facts.desktop) return "desktop_shell";
  if (facts.native) return "native_shell";
  return facts.installed ? "installed_app" : "browser_tab";
}

/**
 * A start with a saved connection is `configured`. One without reads the storage mark, kept apart from the app's own
 * storage so it outlives a wipe (`storage/storage-mark.ts`): `storage_cleared` when it says this container was paired,
 * `fresh` when it says not. Where no mark is read (the desktop and mobile shells), a start without a connection could be
 * either, so it says nothing.
 */
export function startStateOf(configured: boolean, mark: "cleared" | "not_cleared" | undefined): StartState | undefined {
  if (configured) return "configured";
  if (mark === undefined) return undefined;
  return mark === "cleared" ? "storage_cleared" : "fresh";
}
