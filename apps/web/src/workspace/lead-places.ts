import { machineOf, terminalSpaceName } from "@doriface/protocol";
import type { ListedSpace } from "../layout/listed-space.ts";
import { isLead, type Session, spaceOfAddress, terminalTitle } from "./model.ts";

/** Where a lead is, in the names the sidebar gives its space and its machine. */
export interface LeadPlace {
  readonly address: string;
  readonly name: string;
  readonly space: string;
  readonly machine: string;
  /** Its machine cannot be reached now: this is where it was last seen. */
  readonly offline: boolean;
}

/**
 * Every live lead but the one in view, which its own header or tab already names, on any machine. `host` names the
 * machine of a bare address.
 */
export function leadPlaces(
  terminals: readonly Session[],
  spaces: readonly ListedSpace[],
  host: string,
  inView: string | null,
): readonly LeadPlace[] {
  return terminals
    .filter((terminal) => terminal.state === "live" && terminal.address !== inView && isLead(terminal))
    .map((terminal) => ({
      address: terminal.address,
      name: terminalTitle(terminal),
      space: spaceOfAddress(spaces, terminal.address)?.name ?? terminalSpaceName(terminal),
      machine: machineOf(terminal.address) ?? host,
      offline: terminal.offline === true,
    }));
}

/** The machines several leads run on, each once: "studio, build-box". */
export const leadMachines = (leads: readonly LeadPlace[]): string =>
  [...new Set(leads.map((lead) => lead.machine))].join(", ");
