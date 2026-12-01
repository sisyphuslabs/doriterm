import { useSyncExternalStore } from "react";

/**
 * Open file asks for the keyboard in the Files tree (#3201). The tree may not be drawn yet (the inspector was closed,
 * the folder still reading), so the ask waits until a tree has a row to focus, or a Files tab says it has no tree.
 */
let asked = false;
const listeners = new Set<() => void>();

const tell = (next: boolean): void => {
  if (asked === next) return;
  asked = next;
  for (const listener of listeners) listener();
};

export const askTreeFocus = (): void => tell(true);

/** The ask is answered: a tree took the focus, or the Files tab has no tree to give it to. */
export const answerTreeFocus = (): void => tell(false);

export function useTreeFocusAsked(): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => asked,
  );
}
