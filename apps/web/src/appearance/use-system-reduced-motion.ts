import { REDUCED_MOTION_QUERY } from "@doriface/ui";
import { useSyncExternalStore } from "react";

/** At module scope, so React keeps one subscription instead of renewing it on every render. */
function subscribe(listener: () => void): () => void {
  const media = matchMedia(REDUCED_MOTION_QUERY);
  media.addEventListener("change", listener);
  return () => media.removeEventListener("change", listener);
}

const reduces = (): boolean => matchMedia(REDUCED_MOTION_QUERY).matches;

/** Whether the system asks for reduced motion; it changes live, as when the person turns Reduce Motion on. */
export function useSystemReducedMotion(): boolean {
  return useSyncExternalStore(subscribe, reduces);
}
