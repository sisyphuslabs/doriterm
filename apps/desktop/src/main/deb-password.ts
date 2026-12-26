/** electron-updater's own step for a Linux package: runs one command as administrator, after a password prompt. */
interface PackageUpdater {
  runCommandWithSudoIfNeeded(command: string[]): string;
}

const isPackageUpdater = (updater: object): updater is PackageUpdater =>
  typeof Reflect.get(updater, "runCommandWithSudoIfNeeded") === "function";

/** What pkexec's exit codes say about its prompt; any other code is the package tool's own. */
const PROMPTS: Readonly<Record<string, string>> = {
  "126": "The password prompt was cancelled",
  "127": "This computer did not let you act as administrator",
};

/**
 * Asks for the administrator's password once per install (#5099). When `dpkg -i` fails, electron-updater repairs packages
 * with `apt-get` and a prompt of its own, also when what failed was the first prompt; with nothing to repair, that second
 * command succeeds and counts as the update, so the app restarted into the version it had. A prompt that was not answered
 * now ends the install, with a reason a person understands. Does nothing for an AppImage, which needs no password.
 */
export function askOnceForPassword(updater: object): void {
  if (!isPackageUpdater(updater)) return;
  const run = updater.runCommandWithSudoIfNeeded.bind(updater);
  let refused: Error | undefined;
  updater.runCommandWithSudoIfNeeded = (command) => {
    if (command[0] !== "apt-get") refused = undefined;
    if (refused !== undefined) throw refused;
    try {
      return run(command);
    } catch (error) {
      const code = /^Command pkexec exited with code (\d+)$/.exec(error instanceof Error ? error.message : "")?.[1];
      const reason = PROMPTS[code ?? ""];
      if (reason === undefined) throw error;
      refused = new Error(reason, { cause: error });
      throw refused;
    }
  };
}
