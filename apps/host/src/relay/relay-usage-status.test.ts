import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openRelayUsage, relayUsageDoc } from "./relay-usage.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const stateDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "dh-relay-usage-status-"));
  dirs.push(dir);
  return dir;
};

test("a damaged mesh.json leaves the paired devices' names, and the count, readable", async () => {
  const usage = openRelayUsage(stateDir(), "wss://relay.example", () => {});
  try {
    await usage
      .metered(
        { send() {}, onData: () => () => {}, onClose: () => () => {}, close() {} },
        {
          peer: "phone-key",
          kind: "hc",
        },
      )
      .send(new Uint8Array(5));
    const status = usage.status({
      devices: {
        list: () => [{ clientStaticPub: "phone-key", name: "my phone", pairedAt: "2026-12-01T00:00:00.000Z" }],
      },
      mesh: {
        authorizeIndex() {
          throw new Error("mesh.json is damaged");
        },
      },
    });
    expect(status.recent).toMatchObject([{ peer: "phone-key", name: "my phone", sent: 5 }]);
  } finally {
    usage.stop();
  }
});

test("the standalone document says so when the host keeps no uplink, and carries the count when it does", () => {
  expect(relayUsageDoc("host-id", undefined)).toEqual({ v: 1, self: "host-id", usage: null });
  const usage = openRelayUsage(stateDir(), "wss://relay.example", () => {});
  try {
    expect(relayUsageDoc("host-id", usage)).toMatchObject({ v: 1, self: "host-id", usage: { recent: [], days: [] } });
  } finally {
    usage.stop();
  }
});
