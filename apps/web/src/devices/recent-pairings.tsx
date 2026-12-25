import {
  MESH_STATUS_DOC,
  PAIRED_DEVICES_DOC,
  parseMeshStatus,
  type PairedDeviceEntry,
  type PairedDevicesDoc,
  parsePairedDevicesDoc,
  type RecentPairing,
} from "@doriface/protocol";
import { Button, Notice } from "@doriface/ui";
import { useEffect, useState } from "react";
import { useConnection } from "../connection/store.ts";
import { useOpenNotices } from "../mesh/dismissed-notices.ts";
import { MissingJoins } from "../mesh/missing-joins.tsx";
import { shownName } from "../mesh/shown-name.ts";
import { rosterFor } from "../roster/roster.ts";

/** Two groups of the fingerprint: the id the list of devices shows. */
const KEY_START = 9;
const dayOf = (iso: string): string => new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });

const titleOf = ({ kind, name, unasked }: RecentPairing): string =>
  `${kind === "agent" ? "An assistant" : "A device"} that calls itself "${shownName(name)}" was paired${unasked ? ", and nobody was asked" : ""}`;

/** A document of this computer's host, read again whenever the host writes it. */
function useHostDoc<T>(name: string, parse: (value: unknown) => T | undefined): T | undefined {
  const state = useConnection();
  const connection = state.phase === "open" ? state.connection : null;
  const [doc, setDoc] = useState<T>();
  useEffect(() => {
    if (connection === null) return;
    let live = true;
    const read = async (): Promise<void> => {
      const { value } = await connection.call("doc.get", { name });
      if (live) setDoc(parse(value));
    };
    // A read that fails keeps what was read; the next write or gap reads again.
    const again = (): void => void read().catch(() => undefined);
    again();
    const roster = rosterFor(connection);
    const stops = [
      roster.onGap(again),
      roster.onDoc((machine, written) => (machine === null && written === name ? again() : undefined)),
    ];
    return () => {
      live = false;
      for (const stop of stops) stop();
    };
  }, [connection, name, parse]);
  return doc;
}

export interface PairingNoticesProps {
  readonly doc: Pick<PairedDevicesDoc, "recent" | "devices">;
  /** Asks to disconnect a device; null where this client cannot. */
  readonly onDisconnect: ((device: PairedDeviceEntry) => void) | null;
}

/** Who was paired with this computer, until the person puts it away on this device. */
export function PairingNotices({ doc, onDisconnect }: PairingNoticesProps) {
  const { open, dismiss } = useOpenNotices(doc.recent);
  if (open.length === 0) return null;
  const shown = open.toReversed().map((pairing) => {
    const device = doc.devices.find(({ id }) => pairing.fingerprint.replaceAll(" ", "").startsWith(id));
    return (
      <div key={pairing.id} data-pairing-notice={pairing.id}>
        <Notice
          tone={pairing.unasked ? "error" : "info"}
          title={
            pairing.unasked ? <span className="text-status-blocked-text">{titleOf(pairing)}</span> : titleOf(pairing)
          }
        >
          <p>
            {`On ${dayOf(pairing.pairedAt)}. Its key starts with `}
            <span data-selectable className="font-mono tabular-nums">
              {pairing.fingerprint.slice(0, KEY_START)}
            </span>
            .
          </p>
          {device === undefined ? <p>It is not paired any more.</p> : null}
          {device !== undefined && onDisconnect === null ? (
            <p>To disconnect, do it on this computer or in the desktop app.</p>
          ) : null}
          <div className="mt-3 flex flex-wrap gap-2">
            <Button onClick={() => dismiss(pairing)}>Dismiss</Button>
            {device === undefined || onDisconnect === null ? null : (
              <Button variant="destructive" onClick={() => onDisconnect(device)}>
                Disconnect
              </Button>
            )}
          </div>
        </Notice>
      </div>
    );
  });
  return shown;
}

/** What the owner has to see above the devices: joins that may be missing, then who was paired. */
export function RecentPairings({ onDisconnect }: Pick<PairingNoticesProps, "onDisconnect">) {
  const doc = useHostDoc(PAIRED_DEVICES_DOC, parsePairedDevicesDoc);
  const mesh = useHostDoc(MESH_STATUS_DOC, parseMeshStatus);
  return (
    <div className="mb-3 flex flex-col gap-2 empty:hidden">
      {mesh === undefined ? null : <MissingJoins status={mesh} check="Check your currently connected devices below." />}
      {doc === undefined ? null : <PairingNotices doc={doc} onDisconnect={onDisconnect} />}
    </div>
  );
}
