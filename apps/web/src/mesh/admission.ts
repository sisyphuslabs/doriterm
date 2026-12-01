import { JoinRefused } from "@doriface/mesh/join";
import { useSyncExternalStore } from "react";

/**
 * A refusal that asking again on this session cannot change: the join was decided (approved or denied) or its invite
 * expired. The admission stops and shows the reason; a new session asks afresh.
 */
export class AdmissionEnded extends JoinRefused {}

/**
 * Where a paired machine's admission of this browser stands while its session is open: asked, or refused with the
 * machine's own reason. A connected device is in the mesh or on its way in; it is never told to join one (#3069).
 */
export type Admission = { readonly kind: "asking" } | { readonly kind: "refused"; readonly reason: string };

export const ASKING: Admission = { kind: "asking" };

const admissions = new Map<string, Admission>();
const listeners = new Set<() => void>();

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export const admissionOf = (hostId: string): Admission | undefined => admissions.get(hostId);

/** Undefined when nothing is being asked of that machine: the browser is in, or the session closed. */
export function setAdmission(hostId: string, admission: Admission | undefined): void {
  if (admissions.get(hostId) === admission) return;
  if (admission === undefined) admissions.delete(hostId);
  else admissions.set(hostId, admission);
  for (const listener of listeners) listener();
}

export function useAdmission(hostId: string): Admission | undefined {
  return useSyncExternalStore(subscribe, () => admissions.get(hostId));
}

/** What a connected device without a membership says: that it is being added, or the machine's reason it is not yet. */
export function admissionText(admission: Admission | undefined): string {
  switch (admission?.kind) {
    case undefined:
    case "asking":
      return "Adding this device to your mesh…";
    case "refused":
      return `Your machine has not added this device yet: ${admission.reason}`;
  }
}
