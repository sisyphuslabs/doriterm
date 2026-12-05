/**
 * How long a host that slept takes to be reachable through the relay again. Each run starts a real doriface-host
 * process behind its own tap, waits a random 0-30 s (so the pause lands anywhere in the 30 s ping cycle), stops the
 * process with SIGSTOP, stalls its path (every open connection goes silent and never closes, as a NAT mapping that
 * expired during the sleep), holds the pause, and sends SIGCONT. Reachable again is the host's next
 * `relay: connected` log line: the relay took a fresh uplink's answer.
 *
 * SIGSTOP keeps the monotonic clock running, unlike a real suspend on Linux, where it stops and the wall clock jumps;
 * the host's wake watch reads both clocks, so either form is caught.
 *
 *   RELAY_REPO=<owner>/<name> bun run relay:fetch
 *   bun tests/relay/wake-bench.ts <label> 15x10,60x10,120x10,900x2
 *
 * Writes `<label>.json` (every run, in ms) to the working directory and prints a table.
 */
import { startMeshHost } from "./support/mesh/mesh-host.ts";
import { startMeshRelay } from "./support/mesh/relay-front.ts";
import { makeTap } from "./support/mesh/tap.ts";
import { testIp } from "./support/probe.ts";

const PHASE_MS = 30_000;
/** Past the 75 s silence bound plus a redial, so a host that never comes back fails the run instead of hanging. */
const BACK_MS = 300_000;

interface Run {
  readonly pauseS: number;
  readonly ms: number | null;
}

const [label, plan] = process.argv.slice(2);
if (label === undefined || plan === undefined) throw new Error("usage: wake-bench.ts <label> <pause_s>x<runs>,...");
const specs = plan.split(",").map((each) => {
  const [pause = "", runs = ""] = each.split("x");
  return { pauseS: Number(pause), runs: Number(runs) };
});

const relay = await startMeshRelay();
const relayPort = Number(new URL(relay.url).port);

async function oneRun(pauseS: number, name: string): Promise<Run> {
  const tap = makeTap(relayPort, testIp());
  const host = await startMeshHost({ name, relayUrl: tap.url, tap });
  try {
    const pid = host.owned().find((each) => each.kind === "host")?.pid;
    if (pid === undefined) throw new Error(`${name}: no host process`);
    await Bun.sleep(Math.random() * PHASE_MS);
    process.kill(pid, "SIGSTOP");
    tap.stall();
    await Bun.sleep(pauseS * 1000);
    const back = host.nextLog(/relay: connected/, `${name} reachable again`, BACK_MS);
    const resumedAt = performance.now();
    process.kill(pid, "SIGCONT");
    await back;
    return { pauseS, ms: Math.round(performance.now() - resumedAt) };
  } catch (error) {
    console.error(`${name}: ${error instanceof Error ? error.message : String(error)}`);
    return { pauseS, ms: null };
  } finally {
    await host.dispose();
    tap.stop();
  }
}

const seconds = (ms: number): string => `${(ms / 1000).toFixed(2)} s`;

const quantile = (sorted: readonly number[], q: number): number =>
  sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] ?? Number.NaN;

try {
  const runs = await Promise.all(
    specs.flatMap(({ pauseS, runs: count }) =>
      Array.from({ length: count }, (_, index) => oneRun(pauseS, `wb${pauseS}-${index}`)),
    ),
  );
  await Bun.write(`${label}.json`, JSON.stringify(runs, null, 2));
  console.log(`| pause | runs | min | median | p90 | max | failed |`);
  console.log(`|---|---|---|---|---|---|---|`);
  for (const { pauseS } of specs) {
    const all = runs.filter((run) => run.pauseS === pauseS);
    const ok = all.flatMap((run) => (run.ms === null ? [] : [run.ms])).toSorted((a, b) => a - b);
    const s = seconds;
    console.log(
      `| ${pauseS} s | ${all.length} | ${s(ok[0] ?? Number.NaN)} | ${s(quantile(ok, 0.5))} | ${s(quantile(ok, 0.9))} | ${s(ok.at(-1) ?? Number.NaN)} | ${all.length - ok.length} |`,
    );
  }
} finally {
  await relay.stop();
}
