import { connectRelayClient } from "@doriface/relay-client";
import { Database } from "bun:sqlite";
import { afterAll, afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MeteredLink } from "../../apps/host/src/relay/usage-link.ts";
import { UsageMeter } from "../../apps/host/src/relay/usage-meter.ts";
import { UsageStore } from "../../apps/host/src/relay/usage-store.ts";
import { defer, runDeferred } from "./support/cleanup.ts";
import { received } from "./support/links.ts";
import { socketFrom, testIp } from "./support/probe.ts";
import { AsyncQueue } from "./support/queue.ts";
import { type LocalRelay, RELAY_STOP_MS, startLocalRelay } from "./support/relay-dev.ts";
import { inOrder } from "./support/sequential.ts";
import { setUpOnce } from "./support/set-up-once.ts";
import { startTestHost } from "./support/test-host.ts";

setDefaultTimeout(30_000);

let relay: LocalRelay;

setUpOnce(async () => {
  // COUNTS_SYNC: the relay stores what it counts before it forwards, so its store holds every message a peer has.
  relay = await startLocalRelay({ COUNTS_SYNC: "1" });
}, 120_000);

afterAll(() => relay?.stop(), RELAY_STOP_MS);
afterEach(runDeferred);

interface RelayTotals {
  readonly toHost: number;
  readonly toClient: number;
}

/** The relay's product byte totals over every day, read from the Counts store wrangler persisted. */
function relayTotals(): RelayTotals {
  const dir = relay.stateDir;
  if (dir === undefined) throw new Error("the local relay must report its --persist-to directory");
  let toHost = 0;
  let toClient = 0;
  for (const file of new Bun.Glob("**/*Counts*/*.sqlite").scanSync(dir)) {
    const db = new Database(`${dir}/${file}`, { readonly: true });
    try {
      db.run("PRAGMA busy_timeout = 10000");
      const table = db
        .query<{ name: string }, []>("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'forwarded_bytes'")
        .get();
      if (table === null) continue;
      const rows = db
        .query<{ to_host: number; to_client: number }, []>(
          "SELECT to_host, to_client FROM forwarded_bytes WHERE bucket = ''",
        )
        .all();
      for (const row of rows) {
        toHost += row.to_host;
        toClient += row.to_client;
      }
    } finally {
      db.close();
    }
  }
  return { toHost, toClient };
}

const DOWN = [1, 3, 512, 4096, 70_000, 200_001];
const UP = [1, 7, 1024, 65_536, 300_000];
const sum = (sizes: readonly number[]): number => sizes.reduce((total, size) => total + size, 0);

describe("relay byte totals reconcile with the host's own count (#3492, #3489)", () => {
  test("fixed payloads both ways leave a 0-byte difference between the relay's totals and the host's meter", async () => {
    const stateDir = await mkdtemp(join(tmpdir(), "relay-usage-"));
    defer(() => rm(stateDir, { recursive: true, force: true }));
    const meter = new UsageMeter({ relay: new URL(relay.url).origin, store: new UsageStore(stateDir, () => {}) });
    const before = relayTotals();

    const ip = testIp();
    const host = await startTestHost(relay.url, ip);
    const client = await connectRelayClient({
      relayUrl: relay.url,
      hostId: host.uplink.hostId,
      createSocket: socketFrom(ip),
    });
    defer(() => client.close());
    const metered = new MeteredLink(await host.sessions.take(), meter.tap({ peer: "reconcile", kind: "hc" }));
    const atHost = new AsyncQueue<Uint8Array>();
    metered.onData((bytes) => atHost.push(bytes));
    const atClient = received(client);

    // The host answers first: until it does, a session may send only its first message.
    await inOrder(DOWN, async (size) => {
      await metered.send(new Uint8Array(size).fill(2));
      expect((await atClient.take()).byteLength).toBe(size);
    });
    await inOrder(UP, async (size) => {
      client.send(new Uint8Array(size).fill(1));
      expect((await atHost.take()).byteLength).toBe(size);
    });

    const after = relayTotals();
    const counted = meter
      .snapshot()
      .days.reduce((total, day) => ({ received: total.received + day.received, sent: total.sent + day.sent }), {
        received: 0,
        sent: 0,
      });
    expect(counted).toEqual({ received: sum(UP), sent: sum(DOWN) });
    expect(after.toHost - before.toHost - counted.received).toBe(0);
    expect(after.toClient - before.toClient - counted.sent).toBe(0);
  });
});
