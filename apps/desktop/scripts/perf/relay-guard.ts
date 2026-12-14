/**
 * Keeps every probe launch off the release relay (#2399), as the e2e launches are: e2e/host-rig.ts runs a stand-in
 * relay and writes the guard wrapper that starts the app's own packaged host (DORIFACE_HOST_RESOLVED) on it. Windows
 * cannot start a `.ts` file as the host, so the wrapper is compiled with `bun build --compile` and handed to the app
 * as DORIFACE_HOST_BIN. Every label goes through the same wrapper, so the one extra process start falls on both sides.
 */
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";

export interface RelayGuard {
  readonly hostBin: string;
  stop(): void;
}

export async function startRelayGuard(bun: string, dir: string): Promise<RelayGuard> {
  mkdirSync(dir, { recursive: true });
  const appDir = join(import.meta.dirname, "..", "..");
  const wrapper = join(dir, "host-wrapper.ts");
  const rig = spawn(
    bun,
    [
      join(appDir, "e2e", "host-rig.ts"),
      join(appDir, "..", "host", "src", "cli.ts"),
      wrapper,
      join(dir, "records.jsonl"),
    ],
    { cwd: appDir, stdio: ["pipe", "pipe", "inherit"] },
  );
  const line = await new Promise<string>((resolve, reject) => {
    createInterface({ input: rig.stdout }).once("line", resolve);
    rig.once("exit", (code) => reject(new Error(`host-rig exited (code ${String(code)})`)));
  });
  console.log(`relay guard: ${line}`);
  const hostBin = join(dir, process.platform === "win32" ? "host-wrapper.exe" : "host-wrapper");
  execFileSync(bun, ["build", "--compile", wrapper, "--outfile", hostBin], { cwd: appDir, stdio: "inherit" });
  return {
    hostBin,
    stop: () => {
      rig.stdin.end();
      rig.kill();
    },
  };
}
