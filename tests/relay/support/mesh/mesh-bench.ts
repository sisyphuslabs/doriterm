/**
 * A mesh of N local hosts on one local relay (#3488): how long the joins take, how far the mesh converges, how many
 * relay connections each host carries, how often the relay or a host answered 4429, and whether a phone still reaches
 * the busiest host at the end. It reads only what every version reports (taps, `machine.list`), plus `mesh status`'s
 * `sessions` where the host has it, so the same file measures the code before and after a change.
 *
 *   bun tests/relay/support/mesh/mesh-bench.ts [--hosts 30] [--settle-ms 600000] [--out bench.json]
 *
 * It uses the relay `DORIFACE_RELAY_DIR` names (or the pinned one), like the relay suites.
 */
import { parseArgs } from "node:util";
import { seedDevices } from "./devices.ts";
import { dialAs } from "./dial.ts";
import { mintIdentity } from "./identity.ts";
import { type Mesh, startMesh } from "./mesh.ts";
import { type RelaySessions, relaySessionsOf } from "./sessions.ts";

const { values } = parseArgs({
  options: {
    hosts: { type: "string", default: "30" },
    "settle-ms": { type: "string", default: "600000" },
    out: { type: "string" },
  },
});
const count = Number(values.hosts);
const settleMs = Number(values["settle-ms"]);
const names = Array.from({ length: count }, (_, index) => `h${String(index).padStart(2, "0")}`);
const RATE_LIMITED = 4429;

interface HostRow {
  readonly name: string;
  /** Machines its core lists as connected (a full mesh is count - 1). */
  readonly connected: number;
  /** Relay connections the other hosts hold open to it now, pending or active, read from their taps. */
  readonly incoming: number;
  /** 4429 closes the relay sent this host's dials and uplink over the whole run. */
  readonly refused: number;
  /** Its own `mesh status` count by class; absent on a host before #3488. */
  readonly sessions: RelaySessions | undefined;
}

const connectedOf = async (mesh: Mesh, name: string): Promise<number> =>
  (await (await mesh.core(name)).call("machine.list")).machines.filter((machine) => machine.state === "connected")
    .length;

const incomingOf = (mesh: Mesh, hostId: string): number =>
  mesh.hosts.reduce((sum, host) => sum + (host.tap?.openTo(hostId) ?? 0), 0);

async function snapshot(mesh: Mesh): Promise<HostRow[]> {
  const rows: HostRow[] = [];
  for (const host of mesh.hosts) {
    rows.push({
      name: host.name,
      // oxlint-disable-next-line no-await-in-loop -- one CLI and one core call at a time keeps the load off the hosts
      connected: await connectedOf(mesh, host.name),
      incoming: incomingOf(mesh, host.hostId),
      refused: (host.tap?.closeCodes() ?? []).filter((code) => code === RATE_LIMITED).length,
      // oxlint-disable-next-line no-await-in-loop -- as above
      sessions: await relaySessionsOf(host).catch(() => undefined),
    });
  }
  return rows;
}

/** Joins each host through the one before it, else through the host with the fewest connections now. */
async function joinAll(mesh: Mesh): Promise<{ readonly ms: number[]; readonly failed: string[] }> {
  const ms: number[] = [];
  const failed: string[] = [];
  for (const [index, joiner] of names.entries()) {
    if (index === 0) continue;
    const started = performance.now();
    const previous = names[index - 1] ?? "";
    const quietest = names
      .slice(0, index)
      .toSorted((x, y) => incomingOf(mesh, mesh.host(x).hostId) - incomingOf(mesh, mesh.host(y).hostId))[0];
    // oxlint-disable-next-line no-await-in-loop -- a join is one operator step after another
    const joined = await mesh.join(previous, joiner).then(
      () => true,
      // oxlint-disable-next-line no-await-in-loop -- the fallback is the same step, once
      () =>
        quietest === undefined
          ? false
          : mesh.join(quietest, joiner).then(
              () => true,
              () => false,
            ),
    );
    ms.push(Math.round(performance.now() - started));
    if (!joined) failed.push(joiner);
  }
  return { ms, failed };
}

/** The busiest host's verdict on a fresh phone: admitted, or the close code it got. */
async function phoneVerdict(mesh: Mesh, rows: readonly HostRow[]): Promise<{ host: string; verdict: string }> {
  const busiest = rows.toSorted((x, y) => y.incoming - x.incoming)[0];
  if (busiest === undefined) return { host: "", verdict: "no host" };
  const host = mesh.host(busiest.name);
  const phone = mintIdentity();
  seedDevices(host, [{ key: phone.noise.publicKey, name: "bench phone" }]);
  try {
    const dialed = await dialAs(mesh, phone, host);
    if (dialed.kind === "refused") return { host: busiest.name, verdict: `refused ${dialed.code}` };
    dialed.close();
    return { host: busiest.name, verdict: "admitted" };
  } catch (error) {
    const code = typeof error === "object" && error !== null && "code" in error ? String(error.code) : String(error);
    return { host: busiest.name, verdict: `refused ${code}` };
  }
}

const mesh = await startMesh({ names });
try {
  const started = performance.now();
  const joins = await joinAll(mesh);
  const joinedMs = Math.round(performance.now() - started);
  let convergedMs: number | undefined;
  await mesh
    .until(
      `${count} hosts each list ${count - 1} connected machines`,
      async () => {
        for (const name of names) {
          // oxlint-disable-next-line no-await-in-loop -- stops at the first host still short
          if ((await connectedOf(mesh, name)) < count - 1) return false;
        }
        return true;
      },
      settleMs,
    )
    .then(
      () => (convergedMs = Math.round(performance.now() - started)),
      () => undefined,
    );
  const rows = await snapshot(mesh);
  const phone = await phoneVerdict(mesh, rows);
  const result = {
    hosts: count,
    joinMs: {
      total: joinedMs,
      median: joins.ms.toSorted((x, y) => x - y)[Math.floor(joins.ms.length / 2)],
      max: Math.max(...joins.ms),
    },
    joinsFailed: joins.failed,
    convergedMs: convergedMs ?? null,
    connected: {
      min: Math.min(...rows.map((row) => row.connected)),
      max: Math.max(...rows.map((row) => row.connected)),
    },
    incoming: { min: Math.min(...rows.map((row) => row.incoming)), max: Math.max(...rows.map((row) => row.incoming)) },
    refused4429: rows.reduce((sum, row) => sum + row.refused, 0),
    phone,
    rows,
  };
  if (values.out !== undefined) await Bun.write(values.out, `${JSON.stringify(result, null, 2)}\n`);
  console.log(JSON.stringify({ ...result, rows: undefined }, null, 2));
} finally {
  const receipt = await mesh.dispose();
  console.log(`teardown: ${receipt.alive.length} processes alive, ${receipt.listening.length} ports listening`);
}
