/** A released host of a run's own, which leaves nothing of the computer's own host touched. */
import { spawn } from "node:child_process";
import { createWriteStream, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Core } from "../perf/core-rpc.ts";
import { until } from "./fault.ts";

export interface Host {
  readonly version: string;
  readonly link: string;
  readonly log: () => string;
  readonly stop: () => void;
  readonly kill: () => void;
  readonly signal: (name: NodeJS.Signals) => void;
  readonly pid: () => number;
  readonly again: () => Promise<void>;
  /** Ended as a person ends it, and started again on the same state. */
  readonly restart: () => Promise<void>;
}

/** A released host of this run's own, on the hosted relay as test traffic, and its pairing link. */
export async function throwawayHost(program: string, folder: string, line: string, core: Core): Promise<Host> {
  const state = join(folder, "host-state");
  const log = join(folder, "host.log");
  const env = {
    ...core.env,
    HTTPS_PROXY: line,
    https_proxy: line,
    DORIFACE_TELEMETRY_DISABLED: "1",
  };
  const options = ["--state-dir", state];
  const start = () =>
    spawn(
      program,
      [
        "--listen",
        "127.0.0.1:0",
        "--hc",
        core.hc,
        "--session",
        core.session,
        "--relay-traffic",
        "test",
        "--no-resume",
        ...options,
      ],
      { env, stdio: ["ignore", "ignore", "pipe"] },
    );
  let child = start();
  child.stderr.pipe(createWriteStream(log));
  const read = (): string => (existsSync(log) ? readFileSync(log, "utf8") : "");
  // One that never gets there is ended here: nobody else has its number yet.
  const orEnd = (error: unknown): never => {
    child.kill("SIGKILL");
    throw error;
  };
  await until("the host on the relay", 90_000, () => read().includes("relay: connected")).catch(orEnd);
  // Not a call that waits: the host's line to the relay runs in this program.
  const pairing = spawn(program, ["pair", "--no-qr", "--wait-host", "60", ...options], {
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let printed = "";
  for (const stream of [pairing.stdout, pairing.stderr])
    stream.on("data", (bytes: Buffer) => (printed += bytes.toString()));
  const linkIn = (): string | undefined => /doriface:\/\/pair#(\S+)\s/.exec(printed)?.[1];
  await until("the host's pairing link", 60_000, () => linkIn() !== undefined)
    .finally(() => pairing.kill())
    .catch(orEnd);
  const link = linkIn() ?? "";
  const version = / (doriface-host \S+) listening/.exec(read())?.[1] ?? "a host that says no version";
  const kill = (): void => void child.kill("SIGKILL");
  const again = async (): Promise<void> => {
    const connections = read().split("relay: connected").length;
    child = start();
    child.stderr.pipe(createWriteStream(log, { flags: "a" }));
    await until("the host on the relay again", 60_000, () => read().split("relay: connected").length > connections);
  };
  const restart = async (): Promise<void> => {
    const ended = new Promise((resolve) => child.once("exit", resolve));
    child.kill();
    await ended;
    await again();
  };
  const signal = (name: NodeJS.Signals): void => void child.kill(name);
  const pid = (): number => child.pid ?? 0;
  return { version, link, log: read, kill, signal, pid, again, restart, stop: () => void child.kill() };
}
