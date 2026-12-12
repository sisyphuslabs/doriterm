import { stat } from "node:fs/promises";
import { ipcMain, shell } from "electron";
import { OpenPathChannel } from "../shared/open-path.ts";
import { openPathHandler, type OpenPathIpcDeps, type PathFacts } from "./open-path.ts";

const facts = async (path: string): Promise<PathFacts | null> => {
  try {
    const found = await stat(path);
    return {
      file: found.isFile(),
      directory: found.isDirectory(),
      executable: process.platform !== "win32" && (found.mode & 0o111) !== 0,
    };
  } catch {
    // Gone, refused, or a dangling link: nothing the shell can open.
    return null;
  }
};

export function registerOpenPathIpc(deps: Pick<OpenPathIpcDeps, "origin" | "takeGesture">): void {
  const handler = openPathHandler({
    ...deps,
    stat: facts,
    openPath: (path) => shell.openPath(path),
    showItemInFolder: (path) => shell.showItemInFolder(path),
  });
  ipcMain.handle(OpenPathChannel.openPath, (event, candidate: unknown, mode: unknown) =>
    handler(event, candidate, mode),
  );
}
