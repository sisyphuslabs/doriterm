import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ServerWebSocket } from "bun";
import { loadHostIdentity } from "../state/host-keys.ts";
import { HostUplink } from "./host-uplink.ts";

const stateDir = mkdtempSync(join(tmpdir(), "dh-uplink-log-"));
const identity = loadHostIdentity(stateDir);

let answered = Promise.withResolvers<ServerWebSocket<unknown>>();
/** A relay that challenges each uplink and hands the test its socket once the host has answered. */
const relay = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch: (request, server) => (server.upgrade(request) ? undefined : new Response("upgrade", { status: 426 })),
  websocket: {
    open: (ws) => {
      ws.send(new Uint8Array(32));
    },
    message: (ws, message) => {
      if (typeof message !== "string") answered.resolve(ws);
    },
  },
});

afterAll(async () => {
  await relay.stop(true);
  rmSync(stateDir, { recursive: true, force: true });
});

test.each([
  [4408, "idle", "4408: idle"],
  [4408, "", "4408"],
  [4408, "too\tfar\u00e9", "4408: too?far?"],
  [4403, "relay auth timed out", "4403: relay auth timed out"],
])(
  "a closed uplink is logged with the relay's reason beside the code: %p %p reads (%s)",
  async (code, reason, shown) => {
    answered = Promise.withResolvers();
    const closed = Promise.withResolvers<string>();
    const uplink = new HostUplink({
      relayUrl: `http://127.0.0.1:${relay.port}`,
      identity,
      log: (line) => {
        if (line.startsWith("relay: uplink closed")) closed.resolve(line);
      },
    });
    await uplink.start({ onSession: () => {}, onConnected: () => {} });
    try {
      (await answered.promise).close(code, reason);
      expect(await closed.promise).toMatch(new RegExp(`^relay: uplink closed \\(${shown.replaceAll("?", "\\?")}\\); `));
    } finally {
      await uplink.stop();
    }
  },
);

test("the uplink's status follows it: up once answered, reconnecting with the close's reason, stopped on a final close (#2378)", async () => {
  answered = Promise.withResolvers();
  const uplink = new HostUplink({ relayUrl: `http://127.0.0.1:${relay.port}`, identity, log: () => {} });
  let told = Promise.withResolvers<void>();
  const changed = async (): Promise<void> => {
    await told.promise;
    told = Promise.withResolvers();
  };
  await uplink.start({ onSession: () => {}, onConnected: () => {}, onStatus: () => told.resolve() });
  try {
    expect(uplink.status.state).toBe("reconnecting");
    const first = await answered.promise;
    await changed();
    expect(uplink.status).toMatchObject({ state: "up", reason: null });
    answered = Promise.withResolvers();
    first.close(4408, "idle");
    await changed();
    expect(uplink.status).toMatchObject({ state: "reconnecting", reason: "4408: idle" });
    (await answered.promise).close(4409, "replaced");
    await changed();
    expect(uplink.status.state).toBe("up");
    await changed();
    expect(uplink.status).toMatchObject({
      state: "stopped",
      reason: "4409: another doriface-host with this identity took over the uplink",
    });
  } finally {
    await uplink.stop();
  }
});
