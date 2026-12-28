import { readFileSync } from "node:fs";
import { relayWebSocketUrl } from "@doriface/crypto";
import { requestControl } from "../control.ts";
import { inviteFileFromWire } from "../invite-file.ts";
import { PairingStore } from "../state/pairing.ts";

interface Form {
  readonly webOrigin?: string;
  /** Replaces the relay the link names. */
  readonly relayUrl?: string;
}
interface TestOffer {
  readonly url: string;
  readonly code: string;
}

/** The link `given` as the web app opens it, with the relay `form` asks for. */
function linkOf(given: string, { webOrigin = "https://web.example", relayUrl }: Form): string {
  const fragment = new URLSearchParams(new URL(given).hash.slice(1));
  if (relayUrl !== undefined) fragment.set("r", relayWebSocketUrl(relayUrl));
  return `${webOrigin}/pair#${fragment.toString()}`;
}

/** An offer of the running host as this computer's own app shows it: whoever uses it is asked about. */
export async function appOffer(stateDir: string, form: Form = {}): Promise<TestOffer> {
  const answer = Object(await requestControl(stateDir, { op: "pair-open" }));
  if (answer.state !== "pending") throw new Error(`the host opened no offer: ${JSON.stringify(answer)}`);
  const { phoneLink, code } = answer.offer;
  return { url: linkOf(phoneLink, form), code };
}

/**
 * An offer of the running host as a script opens it, which asks nobody about the first device: how a test pairs one when
 * the pairing is not what it is about.
 */
export async function scriptOffer(stateDir: string, form: Form = {}): Promise<TestOffer> {
  const link = { relay: form.relayUrl ?? "wss://relay-doriface.omo.dev" };
  const answer = await requestControl(stateDir, { op: "pair", auto: true, link });
  const code = new PairingStore(stateDir).read()?.code;
  if (code === undefined) throw new Error("the host holds no offer");
  return { url: linkOf(readFileSync(inviteFileFromWire(answer).file, "utf8").trim(), form), code };
}

// Run as a program it prints the app's offer, for a harness that must be able to interrupt a pairing that hangs.
if (import.meta.main) {
  const [stateDir = "", relayUrl = ""] = process.argv.slice(2);
  process.stdout.write(JSON.stringify(await appOffer(stateDir, { relayUrl })));
}
