import { ipcRenderer, webUtils } from "electron";
import { LocalFilesChannel, type LocalFilesBridge } from "../shared/local-files.ts";

/** Electron gives a File's disk path only here, in the preload; the page never reads it off the File itself. */
export const localFiles: LocalFilesBridge = {
  pathForFile: (file) => webUtils.getPathForFile(file),
  async localCore() {
    const id: unknown = await ipcRenderer.invoke(LocalFilesChannel.core);
    return typeof id === "string" ? id : null;
  },
};
