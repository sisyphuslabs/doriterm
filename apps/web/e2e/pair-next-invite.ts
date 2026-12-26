// Run with bun by settings-pair-offer.e2e.ts: redeems the host's pending device offer as a phone would, records the
// device, and opens the host's next (mesh) invitation right after, as the host does on a real pairing (#5394).
import { generateX25519 } from "@doriface/crypto";
import { DeviceStore } from "../../host/src/state/devices.ts";
import { PairingStore } from "../../host/src/state/pairing.ts";

const stateDir = process.argv[2];
if (stateDir === undefined) throw new Error("usage: bun pair-next-invite.ts <state-dir>");
const pairing = new PairingStore(stateDir);
const claim = pairing.claimLink();
if ("refused" in claim) throw new Error(`claim refused: ${claim.reason}`);
if (!claim.complete()) throw new Error("the device offer did not complete");
const device = new DeviceStore(stateDir).add(generateX25519().publicKey, "Safari on iOS");
pairing.offer(Date.now(), true);
console.log(device.name);
