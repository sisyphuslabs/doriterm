import { REDUCED_MOTION_QUERY, reducedMotion } from "@doriface/ui";
import { useSyncExternalStore } from "react";

function subscribeReducedMotion(listener: () => void): () => void {
  if (typeof matchMedia !== "function") return () => {};
  const media = matchMedia(REDUCED_MOTION_QUERY);
  media.addEventListener("change", listener);
  const root = globalThis.document?.documentElement;
  const observer =
    root === undefined || typeof MutationObserver !== "function" ? undefined : new MutationObserver(listener);
  observer?.observe(root as Element, { attributes: true, attributeFilter: ["data-motion"] });
  return () => {
    media.removeEventListener("change", listener);
    observer?.disconnect();
  };
}

const reducedSnapshot = (): boolean => (typeof matchMedia === "function" ? reducedMotion() : false);

export function useReducedMotion(): boolean {
  return useSyncExternalStore(subscribeReducedMotion, reducedSnapshot, () => false);
}
