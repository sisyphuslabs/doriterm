import { useSpaceSelection } from "../layout/space-selection.ts";
import { useMachinesContext } from "../roster/use-machines.ts";
import { type LeadPlace, leadPlaces } from "./lead-places.ts";
import { isLead, type Session } from "./model.ts";
import { useShown } from "./use-shown.ts";

/** Where the leads other than `inView` are, as the lists name them now; no other terminal's title draws them again (#2607). */
export function useLeadPlaces(terminals: readonly Session[], inView: string | null): readonly LeadPlace[] {
  const { spaces } = useSpaceSelection();
  const host = useMachinesContext().entries.find((machine) => machine.local)?.name ?? "";
  return leadPlaces(useShown(terminals.filter(isLead)), spaces, host, inView);
}
