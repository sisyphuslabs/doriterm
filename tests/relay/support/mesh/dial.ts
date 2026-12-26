import { HELLO_REQUEST_LINE } from "@doriface/client";
import {
  type ClientSuite,
  type HostIdentity,
  rawStaticKey,
  SecureLinkError,
  secureLink,
  type SecureLinkOptions,
} from "@doriface/crypto";
import { connectRelayClient } from "@doriface/relay-client";
import { socketFrom, testIp } from "../probe.ts";
import { identityOf } from "./identity.ts";
import type { Mesh } from "./mesh.ts";
import type { MeshHost } from "./mesh-host.ts";

export type Stream = "hc" | "mesh";
const HELLO = new TextEncoder().encode(HELLO_REQUEST_LINE);

/** session-pq-eph: a hybrid kind that needs no pinned key, the one the harness offers every target. */
export const HYBRID: ClientSuite = { kind: "hybrid" };

export type Dialed =
  | {
      readonly kind: "open";
      /** Resolves with the close code once the target (or the relay) ends the session. */
      readonly closed: Promise<number | undefined>;
      /** Plaintext bytes the target sent on the session so far. */
      received(): number;
      /** Asks the target for hc's hello, as every client does first. */
      hello(): void;
      close(): void;
    }
  | { readonly kind: "refused"; readonly code: number | undefined };

/**
 * A client session to `target` through the relay, as the holder of `who`'s Noise key, from the mesh's one source IP,
 * on the hc stream (an hc hello's session) or the mesh stream. A refusal at the handshake comes back as its close code.
 * It offers session-pq-eph (contract v1.14), as an updated client does to a host it pinned: a member whose key has had a
 * hybrid session is refused X25519 (4401), so an X25519 dial would measure that rule instead of the one a spec names.
 */
export async function dialAs(mesh: Mesh, who: HostIdentity, target: MeshHost, stream: Stream = "hc"): Promise<Dialed> {
  const relay = mesh.relay;
  if (relay === undefined) throw new Error("dialAs needs the local relay");
  const link = await connectRelayClient({
    relayUrl: relay.url,
    hostId: target.hostId,
    // Not a mesh host: its own address, so the relay's per-source lookup quota (3) is not the hosts' to share.
    createSocket: socketFrom(testIp()),
  });
  const options: SecureLinkOptions = {
    role: "initiator",
    hostId: target.hostId,
    staticKey: rawStaticKey(who.noise),
    remoteStatic: identityOf(target).noise.publicKey,
    ...(stream === "mesh" ? { stream } : {}),
    suite: HYBRID,
  };
  try {
    const secure = await secureLink(link, options);
    let received = 0;
    secure.onData((bytes) => {
      received += bytes.byteLength;
    });
    const closed = new Promise<number | undefined>((resolve) => {
      secure.onClose((error) => resolve(error instanceof SecureLinkError ? error.code : undefined));
    });
    return {
      kind: "open",
      closed,
      received: () => received,
      hello: () => secure.send(HELLO),
      close: () => secure.close(),
    };
  } catch (error) {
    if (error instanceof SecureLinkError) return { kind: "refused", code: error.code };
    throw error;
  }
}

/** The close code of each dial: a refusal's, or "open" when the target let the session up. */
export const refusalCodes = (dialed: readonly Dialed[]): readonly (number | string | undefined)[] =>
  dialed.map((each) => {
    if (each.kind === "refused") return each.code;
    each.close();
    return "open";
  });
