import { isSameOrigin } from "./origin.ts";

/** What the app origin may hold outright: copying terminal text to the clipboard. */
export const GRANTABLE_PERMISSIONS: ReadonlySet<string> = new Set(["clipboard-sanitized-write"]);

/**
 * `media` is the media kinds Electron names with a `media` permission. Only audio alone is granted, for Soniox
 * dictation, which records in the renderer; a request that asks for the camera too is denied.
 */
export function isGrantable(
  permission: string,
  requestingUrl: string,
  origin: string,
  media: readonly string[] = [],
): boolean {
  const microphone = permission === "media" && media.length === 1 && media[0] === "audio";
  return (GRANTABLE_PERMISSIONS.has(permission) || microphone) && isSameOrigin(requestingUrl, origin);
}
