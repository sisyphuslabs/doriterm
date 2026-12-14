import { LinkAbortedError, LinkCloseError, openWebSocketLink } from "./ws-link.ts";

/**
 * A failure before the socket opened that says nothing of its own: an HTTP refusal of the upgrade (the gateway's 401 for
 * a wrong token) reaches the page as an abnormal close (1006) or as a socket that closed before opening. A close with a
 * code the host or relay chose (4404, 4408, 4400) already says why, and a cancelled attempt says nothing at all.
 */
export function refusedWithoutCode(error: unknown): boolean {
  if (error instanceof LinkAbortedError) return false;
  return !(error instanceof LinkCloseError) || error.code === 1006;
}

/** How long the probe below waits for the host's tokenless route; a host that is there answers on loopback at once. */
const PROBE_MS = 2_000;

/**
 * Whether a host listens at `url`'s port though its `/v1/hc` did not open: the page cannot read the 401 a wrong token
 * gets before the upgrade (#2003), but `/v1/e2ee` on the same port takes no token, so its opening tells a refused token
 * from a host that is not there. Nothing is sent on it, and it is closed at once.
 */
export async function answersWithoutToken(url: string, signal: AbortSignal | undefined): Promise<boolean> {
  const probe = new URL(url);
  probe.pathname = "/v1/e2ee";
  try {
    const link = await openWebSocketLink(probe.toString(), [], { timeoutMs: PROBE_MS, signal });
    link.close();
    return true;
  } catch {
    return false;
  }
}
