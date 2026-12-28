import type { HcConnection } from "@doriface/client";
import {
  MESH_STATUS_DOC,
  type MeshUplink,
  parseMeshStatus,
  parseRelayUsageDoc,
  RELAY_USAGE_DOC,
} from "@doriface/protocol";
import { useEffect, useState } from "react";
import { useRoster } from "../roster/use-roster.ts";

/** Two uplinks are the same shown value when every field is equal; a fresh parse of the same document is equal. */
const sameUplink = (a: MeshUplink | undefined, b: MeshUplink | undefined): boolean =>
  a === b ||
  (a !== undefined && b !== undefined && a.state === b.state && a.since === b.since && a.reason === b.reason);

/**
 * This core's host's relay uplink, from the mesh status it publishes: undefined until read, and while the host is in no
 * mesh or keeps no uplink. Read when the roster opens, on every change to this core's status document and after a gap
 * in the feed, so a host whose uplink drops is said within its publish (#2378).
 */
export function useMeshUplink(connection: HcConnection, replacement: boolean): MeshUplink | undefined {
  const { roster } = useRoster(connection);
  const [readFrom, setReadFrom] = useState<{ connection: HcConnection; uplink: MeshUplink | undefined }>();
  useEffect(() => {
    let live = true;
    let asked = 0;
    const current = async (): Promise<MeshUplink | undefined> => {
      if (replacement) {
        const relay = await connection.call("doc.get", { name: RELAY_USAGE_DOC });
        const uplink = parseRelayUsageDoc(relay.value)?.uplink;
        if (uplink !== undefined) return uplink;
      }
      return parseMeshStatus((await connection.call("doc.get", { name: MESH_STATUS_DOC })).value)?.uplink;
    };
    const read = (): void => {
      asked += 1;
      const mine = asked;
      // A read that fails keeps what the last one said; the next doc event or gap reads it again. A read of the same
      // uplink publishes nothing, so the bar is not drawn again for a document that changed nothing it shows.
      void current().then(
        (uplink) => {
          if (!live || mine !== asked) return undefined;
          setReadFrom((shown) => {
            const shownUplink = shown?.connection === connection ? shown.uplink : undefined;
            return sameUplink(shownUplink, uplink) ? shown : { connection, uplink };
          });
          return undefined;
        },
        () => undefined,
      );
    };
    const stops = [
      roster.onGap(read),
      roster.onDoc((machine, name) =>
        machine === null && (name === MESH_STATUS_DOC || (replacement && name === RELAY_USAGE_DOC))
          ? read()
          : undefined,
      ),
    ];
    read();
    return () => {
      live = false;
      for (const stop of stops) stop();
    };
  }, [connection, roster, replacement]);
  return readFrom?.connection === connection ? readFrom.uplink : undefined;
}
