import type { MeshStatus } from "@doriface/protocol";
import type { DeviceSurface } from "../device-surface.ts";
import type { e2eeDeps } from "../host-e2ee.ts";
import { pairingOfferView } from "../pair-offer.ts";
import { type MeshToolDeps, MeshToolRefused } from "./mesh-tools.ts";

export interface MeshToolParts {
  readonly e2ee: ReturnType<typeof e2eeDeps>;
  readonly devices: DeviceSurface;
  /** The mesh status the control socket answers `mesh status` with. */
  readonly status: () => Promise<MeshStatus | undefined>;
  readonly relayUrl: string;
  readonly version: string;
}

/** The mesh tools' reach into the running host: each entry is the call the control socket makes for the same act. */
export function meshToolDeps({ e2ee, devices, status, relayUrl, version }: MeshToolParts): MeshToolDeps {
  const { hostMesh, meshCommands, identity } = e2ee;
  return {
    host: { version, hostId: identity.hostId, relay: relayUrl },
    // A host whose mesh.json cannot be read says so instead of "in no mesh" (#2951).
    status: async () => {
      const current = await status();
      const unreadable = current === undefined ? e2ee.mesh.unreadable() : undefined;
      if (unreadable !== undefined) throw new MeshToolRefused(unreadable);
      return current;
    },
    pending: () => hostMesh.pending.list(),
    devices: () => devices.list(),
    invite: async () => pairingOfferView({ identity, offer: await hostMesh.pair(false), relayUrl }),
    decide: (nonce, approve, code) => hostMesh.pending.decide(nonce, approve, code),
    revokeDevice: (id) => devices.revoke(id),
    revoke: (request) => meshCommands.revoke(request),
    rename: (request) => meshCommands.rename(request),
    leavePreview: () => meshCommands.leavePreview(),
    leave: (expect) => meshCommands.leave(expect),
  };
}
