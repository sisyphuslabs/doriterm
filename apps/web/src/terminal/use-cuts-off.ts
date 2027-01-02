import type { HcConnection } from "@doriface/client";
import { ATTACHED_DOC, cutsOffIn, machineOf, type MachineView } from "@doriface/protocol";
import { useEffect, useState } from "react";
import { addedOnMember } from "../mesh/groups.ts";

/**
 * Whether the computer that `address`'s machine was added on cuts its line to it off when that falls silent (#5322). Read
 * as the terminal opens, while that computer can still be asked, and again when input is `held`; a read that fails keeps
 * what was known. Only for the words of the notice: nothing is sent or kept by it.
 */
export function useCutsOff(
  connection: Pick<HcConnection, "call">,
  address: string,
  views: readonly MachineView[],
  held: boolean,
): boolean {
  const { member, hostId, name } = addedOnMember(machineOf(address), views) ?? {};
  const machine = member === undefined ? null : `${hostId} ${name}`;
  const [known, setKnown] = useState<{ readonly machine: string; readonly cutsOff: boolean } | null>(null);
  useEffect(() => {
    if (member === undefined || hostId === undefined || name === undefined || machine === null) return undefined;
    let live = true;
    const read = async (): Promise<void> => {
      try {
        const { value } = await connection.call("doc.get", { name: ATTACHED_DOC, on: member });
        if (live) setKnown({ machine, cutsOff: cutsOffIn(value, hostId, name) });
      } catch {
        // That computer is away: what it said last stands.
      }
    };
    void read();
    return () => {
      live = false;
    };
  }, [connection, member, hostId, name, machine, held]);
  return known !== null && known.machine === machine && known.cutsOff;
}
