import { ipcRenderer, webUtils } from "electron";
import { LocalFilesChannel, type LocalFilesBridge } from "../shared/local-files.ts";
import { isMeshJoinAnswer, MeshJoinChannel, type MeshJoinBridge } from "../shared/mesh-join.ts";
import { isMeshRevokeAnswer, MeshRevokeChannel, type MeshRevokeBridge } from "../shared/mesh-revoke.ts";
import { isOpenPathAnswer, OpenPathChannel, type OpenPathBridge } from "../shared/open-path.ts";

/** Electron gives a File's disk path only here, in the preload; the page never reads it off the File itself. */
export const localFiles: LocalFilesBridge & OpenPathBridge & MeshJoinBridge & MeshRevokeBridge = {
  pathForFile: (file) => webUtils.getPathForFile(file),
  async localCore() {
    const id: unknown = await ipcRenderer.invoke(LocalFilesChannel.core);
    return typeof id === "string" ? id : null;
  },
  async openPath(path, mode) {
    const answer: unknown = await ipcRenderer.invoke(OpenPathChannel.openPath, path, mode);
    return isOpenPathAnswer(answer) ? answer : { refused: "failed", reason: "the shell returned no answer" };
  },
  async meshJoin(link, name, from) {
    const answer: unknown = await ipcRenderer.invoke(MeshJoinChannel.meshJoin, link, name, from);
    return isMeshJoinAnswer(answer) ? answer : { refused: "failed", reason: "the shell returned no answer" };
  },
  onMeshJoinDigits(listener) {
    const take = (_event: unknown, digits: unknown): void => {
      if (typeof digits === "string") listener(digits);
    };
    ipcRenderer.on(MeshJoinChannel.digits, take);
    return () => void ipcRenderer.removeListener(MeshJoinChannel.digits, take);
  },
  async meshRevoke(member, expect) {
    const answer: unknown = await ipcRenderer.invoke(MeshRevokeChannel.meshRevoke, member, expect);
    return isMeshRevokeAnswer(answer) ? answer : { refused: "failed", reason: "the shell returned no answer" };
  },
};
