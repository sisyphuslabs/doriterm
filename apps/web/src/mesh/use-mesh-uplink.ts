import type { HcConnection } from "@doriface/client";
import {
  MESH_STATUS_DOC,
  type MeshRelayUsage,
  type MeshStatus,
  type MeshUplink,
  parseMeshStatus,
} from "@doriface/protocol";
import { useEffect, useState } from "react";
import { useRoster } from "../roster/use-roster.ts";

/**
 * One field of the mesh status this core's host publishes: undefined until read, and while the host is in no mesh or
 * writes no such field. Read when the roster opens, on every change to this core's status document and after a gap in
 * the feed, so a change on the host is shown within its publish (#2378). `pick` must keep its identity across renders.
 */
const pickFrom = <T>(value: unknown, pick: (status: MeshStatus) => T | undefined): T | undefined => {
  const status = parseMeshStatus(value);
  return status === undefined ? undefined : pick(status);
};

function useMeshStatusField<T>(connection: HcConnection, pick: (status: MeshStatus) => T | undefined): T | undefined {
  const { roster } = useRoster(connection);
  const [field, setField] = useState<T | undefined>(undefined);
  useEffect(() => {
    let live = true;
    let asked = 0;
    const read = (): void => {
      asked += 1;
      const mine = asked;
      // A read that fails keeps what the last one said; the next doc event or gap reads it again.
      void connection.call("doc.get", { name: MESH_STATUS_DOC }).then(
        (doc) => (live && mine === asked ? setField(pickFrom(doc.value, pick)) : undefined),
        () => undefined,
      );
    };
    read();
    const stops = [
      roster.onGap(read),
      roster.onDoc((machine, name) => (machine === null && name === MESH_STATUS_DOC ? read() : undefined)),
    ];
    return () => {
      live = false;
      for (const stop of stops) stop();
    };
  }, [connection, roster, pick]);
  return field;
}

const pickUplink = (status: MeshStatus): MeshUplink | undefined => status.uplink;
const pickRelayUsage = (status: MeshStatus): MeshRelayUsage | undefined => status.relayUsage;

/** This core's host's relay uplink, from the mesh status it publishes. */
export const useMeshUplink = (connection: HcConnection): MeshUplink | undefined =>
  useMeshStatusField(connection, pickUplink);

/** What this core's host passed through its relay, as it counts it; absent from a host that predates the count. */
export const useRelayUsage = (connection: HcConnection): MeshRelayUsage | undefined =>
  useMeshStatusField(connection, pickRelayUsage);
