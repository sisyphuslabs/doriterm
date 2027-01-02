import type { HcConnection } from "@doriface/client";
import { messageOf } from "@doriface/protocol";
import type { useToastManager } from "@doriface/ui";
import { createContext, useCallback, useContext } from "react";
import { PIN_LABEL } from "./sidebar-model.ts";

/** Pins or unpins a terminal: sets or clears its herdr.pinned label in hc, which every client then reads. */
export type PinTerminal = (address: string, pinned: boolean) => void;

export const PinContext = createContext<PinTerminal>(() => {});

export const usePin = (): PinTerminal => useContext(PinContext);

/** Pins through the connection; says it when that failed. */
export function usePinning(
  connection: HcConnection,
  toasts: Pick<ReturnType<typeof useToastManager>, "add">,
): PinTerminal {
  return useCallback<PinTerminal>(
    (address, pinned) => {
      const labels = { [PIN_LABEL]: pinned ? "1" : "" };
      connection.call("terminal.label", { terminal: address, labels }).catch((error: unknown) => {
        const reason = messageOf(error);
        toasts.add({ type: "error", title: pinned ? "Could not pin it" : "Could not unpin it", description: reason });
      });
    },
    [connection, toasts],
  );
}
