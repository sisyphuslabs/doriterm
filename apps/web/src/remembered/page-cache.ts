import type { ConnectionSettings } from "../connection/settings.ts";
import { desktopBridge } from "../desktop/bridge.ts";
import { ScreenCache } from "../storage/screen-cache.ts";

/** One for the page (see ScreenCache). */
export const screenCache = new ScreenCache();

/**
 * The machine these settings dial, by its id. Until that is known, a host is its address, but the desktop app's own: that
 * one gets another port and token on each start.
 */
export const targetOf = ({ hostId, loopbackUrl }: Pick<ConnectionSettings, "hostId" | "loopbackUrl">): string =>
  hostId !== "" ? hostId : desktopBridge() === null ? loopbackUrl : "this-computer";
