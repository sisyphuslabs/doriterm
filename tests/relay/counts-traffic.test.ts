import { connectRelayClient } from "@doriface/relay-client";
import { Database } from "bun:sqlite";
import { afterAll, afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { defer, runDeferred } from "./support/cleanup.ts";
import { socketFrom, testIp } from "./support/probe.ts";
import { type LocalRelay, RELAY_STOP_MS, startLocalRelay } from "./support/relay-dev.ts";
import { setUpOnce } from "./support/set-up-once.ts";
import { startTestHost } from "./support/test-host.ts";

setDefaultTimeout(30_000);

let relay: LocalRelay;

setUpOnce(async () => {
  relay = await startLocalRelay({ COUNTS_SYNC: "1" });
}, 120_000);

afterAll(() => relay?.stop(), RELAY_STOP_MS);
afterEach(runDeferred);

function sketchRows(prefix: string): number {
  const dir = relay.stateDir;
  if (dir === undefined) throw new Error("relay.stateDir is required to inspect Counts SQLite state");
  let count = 0;
  for (const file of new Bun.Glob("**/*Counts*/*.sqlite").scanSync(dir)) {
    const db = new Database(`${dir}/${file}`, { readonly: true });
    try {
      db.run("PRAGMA busy_timeout = 10000");
      const hasRegisters = db
        .query<{ name: string }, []>("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'registers'")
        .get();
      if (hasRegisters === null) continue;
      const rows = db
        .query<{ sketch: string }, []>("SELECT sketch FROM registers")
        .all()
        .filter((row) => row.sketch.startsWith(prefix));
      count += rows.length;
    } finally {
      db.close();
    }
  }
  return count;
}

describe("relay traffic separation (#3463)", () => {
  test("a test host and client are excluded from product counts while a normal host and client are counted", async () => {
    const beforeTestHost = sketchRows("host|d:");
    const beforeTestReached = sketchRows("reached|d:");
    const beforeTestDevice = sketchRows("device|d:");

    const testHost = await startTestHost(relay.url, testIp(), { traffic: "test" });
    const testClient = await connectRelayClient({
      relayUrl: relay.url,
      hostId: testHost.uplink.hostId,
      bestOf: 1,
      traffic: "test",
      createSocket: socketFrom(testIp()),
    });
    defer(() => testClient.close());
    await testHost.sessions.take();

    expect(sketchRows("host|d:")).toBe(beforeTestHost);
    expect(sketchRows("reached|d:")).toBe(beforeTestReached);
    expect(sketchRows("device|d:")).toBe(beforeTestDevice);
    expect(sketchRows("test:host|d:")).toBeGreaterThan(0);
    expect(sketchRows("test:reached|d:")).toBeGreaterThan(0);
    expect(sketchRows("test:device|d:")).toBeGreaterThan(0);

    const normalHost = await startTestHost(relay.url, testIp());
    const normalClient = await connectRelayClient({
      relayUrl: relay.url,
      hostId: normalHost.uplink.hostId,
      bestOf: 1,
      createSocket: socketFrom(testIp()),
    });
    defer(() => normalClient.close());
    await normalHost.sessions.take();

    expect(sketchRows("host|d:")).toBeGreaterThan(beforeTestHost);
    expect(sketchRows("reached|d:")).toBeGreaterThan(beforeTestReached);
    expect(sketchRows("device|d:")).toBeGreaterThan(beforeTestDevice);
  });

  test("an internal host and client are excluded from product counts and counted in internal", async () => {
    const beforeHost = sketchRows("host|d:");
    const beforeReached = sketchRows("reached|d:");
    const beforeDevice = sketchRows("device|d:");

    const internalHost = await startTestHost(relay.url, testIp(), { traffic: "internal" });
    const internalClient = await connectRelayClient({
      relayUrl: relay.url,
      hostId: internalHost.uplink.hostId,
      bestOf: 1,
      traffic: "internal",
      createSocket: socketFrom(testIp()),
    });
    defer(() => internalClient.close());
    await internalHost.sessions.take();

    expect(sketchRows("host|d:")).toBe(beforeHost);
    expect(sketchRows("reached|d:")).toBe(beforeReached);
    expect(sketchRows("device|d:")).toBe(beforeDevice);
    expect(sketchRows("internal:host|d:")).toBeGreaterThan(0);
    expect(sketchRows("internal:reached|d:")).toBeGreaterThan(0);
    expect(sketchRows("internal:device|d:")).toBeGreaterThan(0);
  });
});
