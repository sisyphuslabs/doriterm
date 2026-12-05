/**
 * How long a host that slept takes to be reachable through the relay again. Each run starts a real doriface-host
 * process behind its own tap, waits a random 0-30 s (so the pause lands anywhere in the 30 s ping cycle), then sleeps
 * it by one of three methods:
 *
 *   stop     SIGSTOP for the pause, then SIGCONT; when it stops, every connection open through the tap goes silent and
 *            never closes, as the path of a laptop that slept behind a NAT mapping that expired (no byte, FIN or RST
 *            reaches either side). Both clocks run through the stop.
 *   suspend  no stop: at one instant the wall clock jumps by the pause (support/clock-shift.c) and the path goes silent
 *            as above. That is what a real suspend on Linux shows a process: its monotonic clock stopped, its wall
 *            clock moved, its timers fired nothing meanwhile, and its old connection is dead.
 *   ntp      the wall clock jumps by the pause and the path stays up: no sleep at all, which must keep the uplink.
 *
 * Reachable again is the first client dial after the wake that the host itself answers: a one-byte first message the
 * host refuses with 4400, carried back by the relay. Dials go every 500 ms, each given 1.5 s. Dropped is the host's
 * `relay: uplink closed` log line, when the host itself gave up its old uplink after the wake.
 *
 *   RELAY_REPO=<owner>/<name> bun run relay:fetch
 *   bun tests/relay/wake-bench.ts <label> 15x10xstop,60x10xsuspend,120x10xntp,...
 *
 * Writes `<label>.json` (every run, in ms) and prints a table.
 */
import { relaySocketUrl } from "@doriface/relay-client";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startMeshHost } from "./support/mesh/mesh-host.ts";
import { startMeshRelay } from "./support/mesh/relay-front.ts";
import { makeTap } from "./support/mesh/tap.ts";
import { socketFrom, testIp } from "./support/probe.ts";

const PHASE_MS = 30_000;
/** Past the 75 s silence bound plus a redial, so a host that never comes back fails the run instead of hanging. */
const BACK_MS = 300_000;
const DIAL_EVERY_MS = 500;
const DIAL_MS = 1_500;
/** Dials rotate over this many source IPs per host, so each stays under the relay's 60 connects a minute. */
const DIAL_IPS = 3;
const HOST_REFUSED = 4400;

type Mode = "stop" | "suspend" | "ntp";
const MODES: ReadonlySet<string> = new Set(["stop", "suspend", "ntp"]);
const isMode = (mode: string): mode is Mode => MODES.has(mode);

interface Run {
  readonly pauseS: number;
  readonly mode: Mode;
  readonly reachableMs: number | null;
  readonly droppedMs: number | null;
}

const [label, plan] = process.argv.slice(2);
if (label === undefined || plan === undefined) {
  throw new Error("usage: wake-bench.ts <label> <pause_s>x<runs>x<stop|suspend|ntp>,...");
}
const specs = plan.split(",").map((each) => {
  const [pause = "", runs = "", mode = ""] = each.split("x");
  if (!isMode(mode)) throw new Error(`unknown mode in ${each}`);
  return { pauseS: Number(pause), runs: Number(runs), mode };
});

const scratch = mkdtempSync(join(tmpdir(), "wake-bench-"));
const shim = join(scratch, "clock-shift.so");
const built = Bun.spawnSync([
  "cc",
  "-shared",
  "-fPIC",
  "-O2",
  "-o",
  shim,
  join(import.meta.dir, "support", "clock-shift.c"),
  "-ldl",
]);
if (built.exitCode !== 0) throw new Error(`building the clock shim failed: ${built.stderr.toString()}`);

const relay = await startMeshRelay();
const relayPort = Number(new URL(relay.url).port);

/** One client dial to `hostId`: true when the host itself answered it. */
function hostAnswers(hostId: string, ip: string): Promise<boolean> {
  const ws = socketFrom(ip)(relaySocketUrl(relay.url, `/v1/client/${hostId}`));
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      ws.close();
      resolve(false);
    }, DIAL_MS);
    ws.addEventListener("open", () => ws.send(new Uint8Array(1)));
    ws.addEventListener("close", (event) => {
      clearTimeout(timer);
      resolve(event.code === HOST_REFUSED);
    });
  });
}

/** Ms from now until a dial the host answers, dialing every {@link DIAL_EVERY_MS}. */
async function untilReachable(hostId: string, ips: readonly string[]): Promise<number> {
  const from = performance.now();
  const reached = Promise.withResolvers<number>();
  let dials = 0;
  const dial = (): void => {
    if (performance.now() - from > BACK_MS) return reached.reject(new Error("never reachable again"));
    const ip = ips[dials % ips.length] ?? "";
    dials += 1;
    void hostAnswers(hostId, ip).then((answered) => (answered ? reached.resolve(performance.now() - from) : undefined));
  };
  dial();
  const timer = setInterval(dial, DIAL_EVERY_MS);
  try {
    return await reached.promise;
  } finally {
    clearInterval(timer);
  }
}

async function oneRun(pauseS: number, mode: Mode, name: string): Promise<Run> {
  const tap = makeTap(relayPort, testIp());
  const ips = Array.from({ length: DIAL_IPS }, () => testIp());
  const host = await startMeshHost({ name, relayUrl: tap.url, tap });
  const shift = join(scratch, `${name}.shift`);
  try {
    await Bun.write(shift, "0");
    await host.stop();
    await host.start({ LD_PRELOAD: shim, CLOCK_SHIFT_FILE: shift });
    await untilReachable(host.hostId, ips);
    await Bun.sleep(Math.random() * PHASE_MS);
    const pid = host.pid();
    if (mode === "stop") {
      process.kill(pid, "SIGSTOP");
      tap.stall();
      await Bun.sleep(pauseS * 1000);
    }
    let droppedMs: number | null = null;
    const resumedAt = performance.now();
    host
      .nextLog(/relay: uplink closed/, `${name} dropping its uplink`, BACK_MS)
      .then(() => (droppedMs = Math.round(performance.now() - resumedAt)))
      .catch(() => undefined);
    if (mode === "stop") process.kill(pid, "SIGCONT");
    else {
      if (mode === "suspend") tap.stall();
      await Bun.write(shift, String(pauseS * 1e9));
    }
    if (mode === "ntp") await Bun.sleep(30_000);
    const reachableMs = Math.round(await untilReachable(host.hostId, ips));
    return { pauseS, mode, reachableMs, droppedMs };
  } catch (error) {
    console.error(`${name}: ${error instanceof Error ? error.message : String(error)}`);
    return { pauseS, mode, reachableMs: null, droppedMs: null };
  } finally {
    await host.dispose();
    tap.stop();
  }
}

const seconds = (ms: number | undefined): string => (ms === undefined ? "-" : `${(ms / 1000).toFixed(2)} s`);
const quantile = (sorted: readonly number[], q: number): number | undefined =>
  sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)];
const sortedOf = (values: readonly (number | null)[]): number[] =>
  values.flatMap((value) => (value === null ? [] : [value])).toSorted((a, b) => a - b);

try {
  const runs = await Promise.all(
    specs.flatMap(({ pauseS, runs: count, mode }) =>
      Array.from({ length: count }, (_, index) => oneRun(pauseS, mode, `wb${pauseS}${mode[0]}${index}`)),
    ),
  );
  await Bun.write(`${label}.json`, JSON.stringify(runs, null, 2));
  console.log("| mode | pause | runs | reachable p50 | p95 | max | host dropped its uplink (runs, max) | failed |");
  console.log("|---|---|---|---|---|---|---|---|");
  for (const { pauseS, mode } of specs) {
    const all = runs.filter((run) => run.pauseS === pauseS && run.mode === mode);
    const reach = sortedOf(all.map((run) => run.reachableMs));
    const drops = sortedOf(all.map((run) => run.droppedMs));
    console.log(
      `| ${mode} | ${pauseS} s | ${all.length} | ${seconds(quantile(reach, 0.5))} | ${seconds(quantile(reach, 0.95))} | ${seconds(reach.at(-1))} | ${drops.length}, ${seconds(drops.at(-1))} | ${all.length - reach.length} |`,
    );
  }
} finally {
  await relay.stop();
  rmSync(scratch, { recursive: true, force: true });
}
