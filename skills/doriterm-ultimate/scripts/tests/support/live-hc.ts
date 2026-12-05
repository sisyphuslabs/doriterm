// A real herdr-core on a scratch session of its own (its own state, runtime and config folders and
// socket), for tests that must prove a call against hc itself rather than a fake. `stop()` ends
// it; the folders go with the test gate's scratch. `HC_BIN` picks the binary, else `hc` on PATH.
import { chmodSync } from "node:fs";
import { join } from "node:path";
import { scratchDir, socketDir } from "./scratch.ts";

export const hcBinary = (): string | null => process.env["HC_BIN"] || Bun.which("hc");

export type LiveHc = {
  readonly socket: string;
  /** A home of the core's own, for the SDK's journal too. */
  readonly home: string;
  readonly stop: () => Promise<void>;
};

export const startLiveHc = async (): Promise<LiveHc> => {
  const hc = hcBinary();
  if (hc === null) throw new Error("no hc binary: set HC_BIN or put hc on PATH");
  const home = scratchDir();
  const run = socketDir();
  chmodSync(run, 0o700);
  const env = {
    ...process.env,
    HOME: home,
    HC_SESSION: `dtu-live-${crypto.randomUUID().slice(0, 8)}`,
    XDG_STATE_HOME: join(home, "state"),
    XDG_RUNTIME_DIR: run,
    XDG_CONFIG_HOME: join(home, "config"),
    HC_SOCKET: join(run, "c.sock"),
  };
  const hcDo = async (args: readonly string[]): Promise<void> => {
    const proc = Bun.spawn([hc, ...args], { env, stdout: "ignore", stderr: "pipe" });
    if ((await proc.exited) !== 0) {
      throw new Error(`hc ${args.join(" ")}: ${await new Response(proc.stderr).text()}`);
    }
  };
  await hcDo(["server", "start"]);
  return { socket: env.HC_SOCKET, home, stop: () => hcDo(["server", "stop"]) };
};
