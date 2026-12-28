import { handoverIn, readHandover, readUiDoc, withReturn } from "@doriface/protocol/panels";
import { useEffect } from "react";
import type { MachineLayout } from "./use-layout-docs.ts";
import { desktopBrowser } from "../browser/browser-bridge.ts";

/**
 * Tells the agents of pages the person gave back while their machine was not here (#5510). The desktop app remembers
 * the press over a start, so it is asked about every hand-over a machine's holds still name, whichever page of the app
 * wrote it and whether or not its pane is drawn. A machine that takes no writes is told when its layout is read again.
 */
export function useLateReturns(layouts: readonly Pick<MachineLayout, "ui" | "editUi">[]): void {
  useEffect(() => {
    const browser = desktopBrowser();
    if (browser?.wasGivenBack === undefined) return;
    for (const { ui, editUi } of layouts)
      for (const address of Object.keys(Object(ui?.raw["holds"]))) {
        const handover = ui === undefined ? null : readHandover(handoverIn(ui, address));
        if (handover === null) continue;
        void browser
          .wasGivenBack(handover.id)
          .then((over) => over && editUi?.((doc) => withReturn(readUiDoc(doc), address, handover.id, Date.now())))
          .catch((error: unknown) =>
            console.error(`${address}: its agent was not told of the return: ${String(error)}`),
          );
      }
  }, [layouts]);
}
