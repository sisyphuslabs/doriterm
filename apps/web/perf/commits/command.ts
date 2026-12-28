import { closeSync, openSync } from "node:fs";

/** Runs `argv` to its end with its output appended to `log`; any exit but 0 is an error that names the log. */
export async function command(
  argv: readonly string[],
  cwd: string,
  env: Readonly<Record<string, string | undefined>>,
  log: string,
): Promise<void> {
  const file = openSync(log, "a");
  try {
    const child = Bun.spawn([...argv], { cwd, env: { ...process.env, ...env }, stdio: ["ignore", file, file] });
    const code = await child.exited;
    if (code !== 0) throw new Error(`${argv.slice(0, 4).join(" ")} exited ${code}, see ${log}`);
  } finally {
    closeSync(file);
  }
}
