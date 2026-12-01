import type { ViewerControl } from "../../../../web/src/viewer/viewer-control.ts";

/** A viewer nobody steers: no saved state, and changes go nowhere. */
export const STILL_VIEWER: ViewerControl = { state: null, onChange: () => undefined };

/** Markdown in the demos links no pictures. */
export const noImage = async (): Promise<string | null> => null;
