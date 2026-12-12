import { relayOriginOf } from "@doriface/crypto";
import type { MeshRelayUsage, MeshUplink, RelayUsageDoc } from "@doriface/protocol";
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
  /** A relay session the uplink opened: a restore names no one and counts as an anonymous restore. */
  counted(session: RelayLink & { readonly restore: boolean }): MeteredLink;
  /** The numbers the status shows, each peer under the name this host knows it by now. */
  status(names?: PeerNameSources): MeshRelayUsage;
  stop(): void;
}

/** The mesh's authorize index, or none while mesh.json cannot be read: the count shows, without the members' names. */
function indexOf(mesh: PeerNameSources["mesh"]): AuthorizeIndex | undefined {
  try {
    return mesh.authorizeIndex();
  } catch {
    return undefined;
  }
}

function namesOf(sources: PeerNameSources | undefined): (peer: string) => string | undefined {
  if (sources === undefined) return () => undefined;
  const devices = new Map(sources.devices.list().map((device) => [device.clientStaticPub, device.name]));
  const index = indexOf(sources.mesh);
  return (peer) => devices.get(peer) ?? index?.member(peer)?.name ?? index?.client(peer)?.name;
}

/** The `doriface-relay-usage` document this host writes on its own core: its count, or null when it keeps no uplink. */
export const relayUsageDoc = (
  self: string,
  usage: RelayUsage | undefined,
  names?: PeerNameSources,
  uplink?: MeshUplink,
): RelayUsageDoc => ({
  v: 1,
  self,
  usage: usage?.status(names) ?? null,
  ...(uplink === undefined ? {} : { uplink }),
});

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
    counted: (session) =>
      new MeteredLink(session, meter.tap(session.restore ? { peer: "anonymous", kind: "restore" } : undefined)),
    status: (names) => meter.snapshot(namesOf(names)),
    stop: () => {
      clearInterval(timer);
      flush();
    },
  };
}

/** The relay usage of a host that keeps state and an uplink, stopped with the host; none for any other host. */
export function openHostRelayUsage(
  stateDir: string | undefined,
  relay: { readonly url: string } | undefined,
  log: (line: string) => void,
  started: (name: string, stop: () => unknown) => void,
): RelayUsage | undefined {
  if (stateDir === undefined || relay === undefined) return undefined;
  const usage = openRelayUsage(stateDir, relay.url, log);
  started("relay usage", () => usage.stop());
  return usage;
}
