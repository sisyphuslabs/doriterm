import {
  MESH_STATUS_DOC,
  PAIRED_DEVICES_DOC,
  type PairedDeviceEntry,
  type PairedDevicesDoc,
  type RecentPairing,
} from "@doriface/protocol";
import { Button, Notice } from "@doriface/ui";
import { useEffect, useState } from "react";
import { useConnection } from "../connection/store.ts";
import { useOpenNotices } from "../mesh/dismissed-notices.ts";
import { MissingJoins } from "../mesh/missing-joins.tsx";
import { shownName } from "../mesh/shown-name.ts";
import { meshCallsOf } from "../mesh/use-mesh.ts";
import { rosterFor } from "../roster/roster.ts";
import { type Told, toldPairings } from "./told-pairings.ts";

/** Two groups of the fingerprint: the id the list of devices shows. */
const KEY_START = 9;
const dayOf = (iso: string): string => new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });

const titleOf = ({ kind, name, unasked }: RecentPairing, machine: string | null): string =>
  `${kind === "agent" ? "An assistant" : "A device"} that calls itself "${shownName(name)}" was paired${machine === null ? "" : ` with ${machine}`}${unasked ? ", and nobody was asked" : ""}`;

const TOLD_DOCS: ReadonlySet<string> = new Set([MESH_STATUS_DOC, PAIRED_DEVICES_DOC]);

/** What the computers of the mesh tell of, read again whenever one of their hosts writes it or a computer comes or goes. */
function useTold(): Told | undefined {
  const state = useConnection();
  const connection = state.phase === "open" ? state.connection : null;
  const [told, setTold] = useState<Told>();
  useEffect(() => {
    if (connection === null) return;
    let live = true;
    const roster = rosterFor(connection);
    const calls = meshCallsOf(connection, roster);
    const read = async (): Promise<void> => {
      const next = await toldPairings(calls);
      if (live) setTold(next);
    };
    // A read that fails keeps what was read; the next write or gap reads again.
    const again = (): void => void read().catch(() => undefined);
    again();
    const stops = [
      roster.onGap(again),
      roster.onChange((change) => (change.kind.startsWith("machine-") ? again() : undefined)),
      roster.onDoc((_machine, written) => (TOLD_DOCS.has(written) ? again() : undefined)),
    ];
    return () => {
      live = false;
      for (const stop of stops) stop();
    };
  }, [connection]);
  return told;
}

export interface PairingNoticesProps {
  readonly doc: Pick<PairedDevicesDoc, "recent" | "devices">;
  /** The other computer they were paired with; null for the one this app is connected to. */
  readonly machine?: string | null | undefined;
  /** Asks to disconnect a device; null where this client cannot. */
  readonly onDisconnect: ((device: PairedDeviceEntry) => void) | null;
}

/** Who was paired with a computer, until the person puts it away on this device. */
export function PairingNotices({ doc, machine = null, onDisconnect }: PairingNoticesProps) {
  const { open, dismiss } = useOpenNotices(doc.recent);
  if (open.length === 0) return null;
  const shown = open.toReversed().map((pairing) => {
    const device = doc.devices.find(({ id }) => pairing.fingerprint.replaceAll(" ", "").startsWith(id));
    return (
      <div key={pairing.id} data-pairing-notice={pairing.id}>
        <Notice
          tone={pairing.unasked ? "error" : "info"}
          title={
            pairing.unasked ? (
              <span className="text-status-blocked-text">{titleOf(pairing, machine)}</span>
            ) : (
              titleOf(pairing, machine)
            )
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
            <p>{`To disconnect, do it on ${machine ?? "this computer"} or in the desktop app${machine === null ? "" : " there"}.`}</p>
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
  const { mesh, pairings = [] } = useTold() ?? {};
  return (
    <div className="mb-3 flex flex-col gap-2 empty:hidden">
      {mesh === undefined ? null : <MissingJoins status={mesh} check="Check your currently connected devices below." />}
      {pairings.map(({ machine, doc }) => (
        <PairingNotices
          key={machine ?? ""}
          machine={machine}
          doc={doc}
          onDisconnect={machine === null ? onDisconnect : null}
        />
      ))}
    </div>
  );
}
