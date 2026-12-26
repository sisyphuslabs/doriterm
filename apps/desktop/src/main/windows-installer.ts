import { spawn } from "node:child_process";
import { join } from "node:path";

/** electron-updater's own parts of a Windows install: what starts a program, what quits, and its mark of one under way. */
interface WindowsUpdater {
  readonly app: { quit(): void };
  quitAndInstallCalled: boolean;
  spawnLog(program: string, args?: readonly string[]): Promise<boolean>;
}

const isWindowsUpdater = (updater: object): updater is WindowsUpdater =>
  typeof Reflect.get(updater, "spawnLog") === "function" && "quitAndInstallCalled" in updater;

export interface InstallerStart {
  /** Electron's shell.openPath: answers with Windows' reason, or with nothing once the file is open. */
  readonly openPath: (file: string) => Promise<string>;
  /** Windows is asked to start the installer as administrator. Its answer can take a person's time. */
  readonly asking: () => void;
  /** The installer did not start, and nothing else will try. */
  readonly failed: (message: string) => void;
}

const sentence = (text: string): string => text.trim().replace(/\.$/, "");

/**
 * Runs elevate.exe, which ends once Windows has started the program or has not: 0 or 1. Its words are not read: on
 * Windows 2025 only the first letter of them arrives.
 */
const elevate = (program: string, args: readonly string[]): Promise<void> =>
  new Promise((resolve, reject) => {
    const asked = spawn(program, args, { stdio: "ignore", detached: true });
    asked.on("error", reject);
    asked.on("close", (code) =>
      code === 0 ? resolve() : reject(new Error("Windows did not start the installer as administrator")),
    );
  });

function reasonOf(error: unknown): string {
  const code: unknown = Reflect.get(Object(error), "code");
  if (code === "EPERM" || code === "EACCES") return "Windows did not allow the installer to run";
  if (typeof code === "string") return `Windows could not start the installer (${code})`;
  return error instanceof Error ? error.message : String(error);
}

/**
 * Windows: quits for an update only once its installer has started (#5309). electron-updater quits right after it has asked
 * Windows to start one. It does not wait for elevate.exe, its second try, and never reads what that or its third try, the
 * shell, answered. So those two tries are made here in the same order, and electron-updater's quit waits for the last one.
 * When that has failed, the app stays and electron-updater's own mark is undone, or it would ignore the next press. An
 * installer that starts at once holds nothing up. Does nothing for an updater without those parts.
 */
export function holdQuitUntilStarted(updater: object, { openPath, asking, failed }: InstallerStart): void {
  if (!isWindowsUpdater(updater)) return;
  const spawnLog = updater.spawnLog.bind(updater);
  const quit = updater.app.quit.bind(updater.app);
  const elevated = join(process.resourcesPath, "elevate.exe");
  const start = async (program: string, args: readonly string[]): Promise<void> => {
    if (program !== elevated) {
      try {
        await spawnLog(program, args);
        return;
      } catch (error) {
        const code: unknown = Reflect.get(Object(error), "code");
        if (code === "ENOENT") {
          const reason = await openPath(program);
          if (reason === "") return;
          throw new Error(`Windows could not open the installer: ${sentence(reason)}`, { cause: error });
        }
        if (code !== "UNKNOWN" && code !== "EACCES") throw error;
      }
    }
    asking();
    await elevate(elevated, program === elevated ? args : [program, ...args]);
  };
  let started: Promise<boolean> = Promise.resolve(true);
  updater.spawnLog = (program, args = []) => {
    started = start(program, args).then(
      () => true,
      (error: unknown) => {
        updater.quitAndInstallCalled = false;
        failed(reasonOf(error));
        return false;
      },
    );
    return started;
  };
  updater.app.quit = () => void started.then((yes) => yes && quit());
}
