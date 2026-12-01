import { execFile } from "node:child_process";
import { ipcMain } from "electron";
import { LocalFilesChannel } from "../shared/local-files.ts";
import { localCoreHandler } from "./local-core.ts";

export interface LocalFilesDeps {
  readonly origin: string;
  /** The hc the local host runs, and the environment it runs with, so both name the same core. */
  readonly hc: () => string | undefined;
  readonly env: Readonly<Record<string, string | undefined>>;
}

export function registerLocalFilesIpc(deps: LocalFilesDeps): void {
  const status = (): Promise<string> =>
    new Promise((resolve, reject) => {
      const hc = deps.hc();
      if (hc === undefined) {
        reject(new Error("no hc on this computer"));
        return;
      }
      execFile(hc, ["server", "status"], { env: { ...deps.env }, timeout: 5000 }, (error, stdout) =>
        error === null ? resolve(stdout) : reject(error),
      );
    });
  const handler = localCoreHandler({ origin: deps.origin, status });
  ipcMain.handle(LocalFilesChannel.core, (event) => handler(event));
}
