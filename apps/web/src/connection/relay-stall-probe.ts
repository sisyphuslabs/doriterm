import type { ByteLink } from "@doriface/client";
import { FirstLink, type SendWindowStalls, WebSocketLink } from "@doriface/relay-client";

/**
 * A test hook, as crash-probe is: the soak sets `window.__dorifaceRelayStalls` to an array before the page loads, and
 * every relay link a session starts on or is resumed on adds a read-only reader for its credit stalls. Nothing in the app sets it.
 */
export function recordRelayLink(link: ByteLink | undefined): void {
  const readers: unknown = Reflect.get(globalThis, "__dorifaceRelayStalls");
  if (!Array.isArray(readers)) return;
  if (link instanceof WebSocketLink) readers.push((): SendWindowStalls => link.stalls);
  else if (link instanceof FirstLink) readers.push((): SendWindowStalls => link.stalls);
}
