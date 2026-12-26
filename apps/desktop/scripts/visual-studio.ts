import { join } from "node:path";

/** An argument with a space is quoted as on the command line. */
export const quote = (argument: string): string => (/\s/.test(argument) ? `"${argument}"` : argument);

/**
 * Runs the commands in order in `directory`, with Visual Studio's compiler environment for the CPU this runs on, and
 * stops at the first that fails. They go through a script file, not cmd /c with a quoted line: Windows PowerShell adds
 * its own quotes around such a line, and cmd then reads the path of vcvarsall.bat as broken (#749).
 */
export async function runWithVisualStudio(
  root: string,
  directory: string,
  commands: readonly (readonly string[])[],
): Promise<boolean> {
  const script = join(directory, "visual-studio.cmd");
  const lines = commands.map((command) => `@${command.map(quote).join(" ")} || exit /b 1`);
  await Bun.write(script, `${[`@cd /d "${directory}" || exit /b 1`, ...lines].join("\r\n")}\r\n`);
  const proc = Bun.spawn(
    [
      "powershell.exe",
      "-NoProfile",
      "-ExecutionPolicy",
      "Bypass",
      "-File",
      join(root, "scripts", "visual-studio.ps1"),
      "-Script",
      script,
      "-Arch",
      process.arch,
    ],
    { env: process.env, stdout: "inherit", stderr: "inherit" },
  );
  return (await proc.exited) === 0;
}
