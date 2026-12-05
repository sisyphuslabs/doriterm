import { relayOriginOf } from "@doriface/crypto";
import type { MeshRelayUsage } from "@doriface/protocol";
import type { AuthorizeIndex } from "../mesh/authorize-index.ts";
import type { DeviceStore } from "../state/devices.ts";
import { MeteredLink, type RelayLink } from "./usage-link.ts";
import { type UsagePeer, UsageMeter } from "./usage-meter.ts";
import { UsageStore } from "./usage-store.ts";

/** How often the day totals go to the state dir; a stop writes them too, so at most this much is lost to a crash. */
const FLUSH_MS = 5 * 60_000;

/** Where the names a status shows come from: the paired devices, then the mesh's members and clients. */
export interface PeerNameSources {
  readonly devices: Pick<DeviceStore, "list">;
  readonly mesh: { authorizeIndex(): AuthorizeIndex | undefined };
}

export interface RelayUsage {
  /** Counts `link` from now on; `peer` names it at once, else the handshake does through `peerKnown`. */
  metered(link: RelayLink, peer?: UsagePeer, relayUrl?: string): MeteredLink;
  /** A restore session, which names no one: it counts as an anonymous restore. */
  anonymous(link: RelayLink): MeteredLink;
  /** The numbers the status shows, each peer under the name this host knows it by now. */
  status(names?: PeerNameSources): MeshRelayUsage;
  /** The status document's one field for them. */
  statusField(names?: PeerNameSources): { readonly relayUsage: MeshRelayUsage };
  stop(): void;
}

function namesOf(sources: PeerNameSources | undefined): (peer: string) => string | undefined {
  if (sources === undefined) return () => undefined;
  const devices = new Map(sources.devices.list().map((device) => [device.clientStaticPub, device.name]));
  const index = sources.mesh.authorizeIndex();
  return (peer) => devices.get(peer) ?? index?.member(peer)?.name ?? index?.client(peer)?.name;
}

/** The relay usage of a host that keeps an uplink to `relayUrl`, counted on this host and kept in `stateDir`. */
export function openRelayUsage(stateDir: string, relayUrl: string, log: (line: string) => void): RelayUsage {
  const meter = new UsageMeter({ relay: relayOriginOf(relayUrl), store: new UsageStore(stateDir, log) });
  const flush = (): void => {
    try {
      meter.flush();
    } catch (error) {
      log(`relay usage: cannot write the day totals: ${String(error)}`);
    }
  };
  const timer = setInterval(flush, FLUSH_MS);
  timer.unref();
  return {
    metered: (link, peer, url) =>
      new MeteredLink(link, meter.tap(peer, url === undefined ? undefined : relayOriginOf(url))),
    anonymous: (link) => new MeteredLink(link, meter.tap({ peer: "anonymous", kind: "restore" })),
    status: (names) => meter.snapshot(namesOf(names)),
    statusField: (names) => ({ relayUsage: meter.snapshot(namesOf(names)) }),
    stop: () => {
      clearInterval(timer);
      flush();
    },
  };
}
