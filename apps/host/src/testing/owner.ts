import { agentPairingCode } from "@doriface/crypto";
import { requestControl } from "../control.ts";

/** The owner beside the running host types the digits a device shows, which come from its own handshake. */
export async function ownerLetsIn(stateDir: string, handshakeHash: Uint8Array): Promise<void> {
  const { nonce } = Object(await requestControl(stateDir, { op: "mesh-pending" }));
  const code = agentPairingCode(handshakeHash);
  await requestControl(stateDir, { op: "mesh-approve", nonce, approve: true, code });
}
