import { relayWebSocketUrl } from "@doriface/crypto";
import { requestControl } from "../control.ts";

/**
 * An offer of the running host as this computer's own app shows it, which connects without asking: how a test pairs a
 * device when the pairing is not what it is about. `relayUrl` replaces the relay the link names.
 */
export async function appOffer(
  stateDir: string,
  { webOrigin = "https://web.example", relayUrl }: { readonly webOrigin?: string; readonly relayUrl?: string } = {},
): Promise<{ readonly url: string; readonly code: string }> {
  const answer = Object(await requestControl(stateDir, { op: "pair-open" }));
  if (answer.state !== "pending") throw new Error(`the host opened no offer: ${JSON.stringify(answer)}`);
  const { phoneLink, code } = answer.offer;
  const fragment = new URLSearchParams(new URL(phoneLink).hash.slice(1));
  if (relayUrl !== undefined) fragment.set("r", relayWebSocketUrl(relayUrl));
  return { url: `${webOrigin}/pair#${fragment.toString()}`, code };
}

// Run as a program it prints the offer, for a harness that must be able to interrupt a pairing that hangs.
if (import.meta.main) {
  const [stateDir = "", relayUrl = ""] = process.argv.slice(2);
  process.stdout.write(JSON.stringify(await appOffer(stateDir, { relayUrl })));
}
