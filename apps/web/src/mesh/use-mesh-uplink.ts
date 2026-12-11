import type { HcConnection } from "@doriface/client";
import { MESH_STATUS_DOC, type MeshUplink, parseMeshStatus } from "@doriface/protocol";
import { useEffect, useState } from "react";
import { useRoster } from "../roster/use-roster.ts";

/**
 * This core's host's relay uplink, from the mesh status it publishes: undefined until read, and while the host is in no
 * mesh or keeps no uplink. Read when the roster opens, on every change to this core's status document and after a gap
 * in the feed, so a host whose uplink drops is said within its publish (#2378).
 */
export function useMeshUplink(connection: HcConnection): MeshUplink | undefined {
  const { roster } = useRoster(connection);
  const [readFrom, setReadFrom] = useState<{ connection: HcConnection; uplink: MeshUplink | undefined }>();
  useEffect(() => {
    let live = true;
    let asked = 0;
    const read = (): void => {
      asked += 1;
      const mine = asked;
      // A read that fails keeps what the last one said; the next doc event or gap reads it again.
      void connection.call("doc.get", { name: MESH_STATUS_DOC }).then(
        (doc) =>
          live && mine === asked ? setReadFrom({ connection, uplink: parseMeshStatus(doc.value)?.uplink }) : undefined,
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
  }, [connection, roster]);
  return readFrom?.connection === connection ? readFrom.uplink : undefined;
}
