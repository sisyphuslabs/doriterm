import {
  PAIRED_DEVICES_DOC,
  type PairedDeviceEntry,
  type PairedDevicesDoc,
  parsePairedDevicesDoc,
  type RecentPairing,
} from "@doriface/protocol";
import { Button, Notice } from "@doriface/ui";
import { useEffect, useState } from "react";
import { useConnection } from "../connection/store.ts";
import { useOpenNotices } from "../mesh/dismissed-notices.ts";
import { shownName } from "../mesh/shown-name.ts";
import { rosterFor } from "../roster/roster.ts";

/** Two groups of the fingerprint: the id the list of devices shows. */
const KEY_START = 9;
const dayOf = (iso: string): string => new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });

const titleOf = ({ kind, name, unasked }: RecentPairing): string =>
  `${kind === "agent" ? "An assistant" : "A device"} that calls itself "${shownName(name)}" was paired${unasked ? ", and nobody was asked" : ""}`;

/** What this computer's host tells of its devices, read again whenever it writes it. */
function useDevicesDoc(): PairedDevicesDoc | undefined {
  const state = useConnection();
  const connection = state.phase === "open" ? state.connection : null;
  const [doc, setDoc] = useState<PairedDevicesDoc>();
  useEffect(() => {
    if (connection === null) return;
    let live = true;
    const read = async (): Promise<void> => {
      const { value } = await connection.call("doc.get", { name: PAIRED_DEVICES_DOC });
      if (live) setDoc(parsePairedDevicesDoc(value));
    };
    // A read that fails keeps what was read; the next write or gap reads again.
    const again = (): void => void read().catch(() => undefined);
    again();
    const roster = rosterFor(connection);
    const stops = [
      roster.onGap(again),
      roster.onDoc((machine, name) => (machine === null && name === PAIRED_DEVICES_DOC ? again() : undefined)),
    ];
    return () => {
      live = false;
      for (const stop of stops) stop();
    };
  }, [connection]);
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
  return <div className="mb-3 flex flex-col gap-2">{shown}</div>;
}

export function RecentPairings({ onDisconnect }: Pick<PairingNoticesProps, "onDisconnect">) {
  const doc = useDevicesDoc();
  return doc === undefined ? null : <PairingNotices doc={doc} onDisconnect={onDisconnect} />;
}
