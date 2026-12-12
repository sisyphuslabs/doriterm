import { BrowserWindow, dialog, ipcMain, type IpcMainInvokeEvent } from "electron";
import { isSameOrigin } from "../config/origin.ts";
import { coreUpdateChannels, type CoreUpdateOffer } from "../shared/core-update.ts";
import { CoreUpdater } from "./core-updater.ts";
import type { HostContext } from "./host-command.ts";

function confirm(window: BrowserWindow, offer: CoreUpdateOffer): Promise<boolean> {
  return dialog
    .showMessageBox(window, {
      type: "warning",
      title: "Update local herdr-core?",
      message: `Update herdr-core from ${offer.current} to ${offer.version}?`,
      detail:
        "Terminals keep running during the core restart. Their connections briefly drop and then reconnect. " +
        "Open terminals can keep using the old core's terminal processes, so some fixes apply only to new terminals.",
      buttons: ["Cancel", "Update and restart core"],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    })
    .then(({ response }) => response === 1);
}

export function registerCoreUpdateIpc(origin: string, context: HostContext, hc: () => string | undefined): void {
  const core = new CoreUpdater(context, hc);
  const windowOf = (event: IpcMainInvokeEvent): BrowserWindow => {
    const frame = event.senderFrame;
    const window = BrowserWindow.fromWebContents(event.sender);
    if (window === null || frame === null || frame !== event.sender.mainFrame || !isSameOrigin(frame.url, origin)) {
      throw new Error("Refused a core update request outside the app window.");
    }
    return window;
  };
  ipcMain.handle(coreUpdateChannels.check, (event) => {
    windowOf(event);
    return core.check();
  });
  ipcMain.handle(coreUpdateChannels.apply, (event) => {
    const window = windowOf(event);
    return core.apply((offer) => confirm(window, offer));
  });
}
