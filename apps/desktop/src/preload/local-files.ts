import { ipcRenderer, webUtils } from "electron";
import { LocalFilesChannel, type LocalFilesBridge } from "../shared/local-files.ts";
import { isMeshJoinAnswer, MeshJoinChannel, type MeshJoinBridge } from "../shared/mesh-join.ts";
import { isOpenPathAnswer, OpenPathChannel, type OpenPathBridge } from "../shared/open-path.ts";

/** Electron gives a File's disk path only here, in the preload; the page never reads it off the File itself. */
export const localFiles: LocalFilesBridge & OpenPathBridge & MeshJoinBridge = {
  pathForFile: (file) => webUtils.getPathForFile(file),
  async localCore() {
    const id: unknown = await ipcRenderer.invoke(LocalFilesChannel.core);
    return typeof id === "string" ? id : null;
  },
  async openPath(path, mode) {
    const answer: unknown = await ipcRenderer.invoke(OpenPathChannel.openPath, path, mode);
    return isOpenPathAnswer(answer) ? answer : { refused: "failed", reason: "the shell returned no answer" };
  },
  async meshJoin(link, name) {
    const answer: unknown = await ipcRenderer.invoke(MeshJoinChannel.meshJoin, link, name);
    return isMeshJoinAnswer(answer) ? answer : { refused: "failed", reason: "the shell returned no answer" };
  },
};
