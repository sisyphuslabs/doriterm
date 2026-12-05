import type { HcConnection } from "@doriface/client";
import { type MeshRelayUsage, parseRelayUsageDoc, RELAY_USAGE_DOC } from "@doriface/protocol";
import { useEffect, useState } from "react";
import { useRoster } from "../roster/use-roster.ts";

/**
 * Where the connected host's relay count stands: still being read, counted, kept by a host with no relay uplink, or
 * absent because the host predates the count (#3489). A host writes its document once its writers start, with the first
 * pipe a client opens, so a document that is not there yet is read again on its first write.
 */
export type RelayUsageState =
  | { readonly kind: "loading" }
  | { readonly kind: "counted"; readonly usage: MeshRelayUsage }
  | { readonly kind: "no-uplink" }
  | { readonly kind: "older-host" };

const stateOf = (value: unknown): RelayUsageState => {
  const doc = parseRelayUsageDoc(value);
  if (doc === undefined) return { kind: "older-host" };
  return doc.usage === null ? { kind: "no-uplink" } : { kind: "counted", usage: doc.usage };
};

/** The connected host's relay usage document, read when the roster opens, on each change to it and after a gap. */
export function useRelayUsage(connection: HcConnection): RelayUsageState {
  const { roster } = useRoster(connection);
  const [state, setState] = useState<RelayUsageState>({ kind: "loading" });
  useEffect(() => {
    let live = true;
    let asked = 0;
    const read = (): void => {
      asked += 1;
      const mine = asked;
      // A read that fails keeps what the last one said; the next doc event or gap reads it again.
      void connection.call("doc.get", { name: RELAY_USAGE_DOC }).then(
        (doc) => (live && mine === asked ? setState(stateOf(doc.value)) : undefined),
        () => undefined,
      );
    };
    read();
    const stops = [
      roster.onGap(read),
      roster.onDoc((machine, name) => (machine === null && name === RELAY_USAGE_DOC ? read() : undefined)),
    ];
    return () => {
      live = false;
      for (const stop of stops) stop();
    };
  }, [connection, roster]);
  return state;
}
