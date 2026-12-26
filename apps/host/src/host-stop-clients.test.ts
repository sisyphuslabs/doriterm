import { generateX25519, rawStaticKey, secureLink } from "@doriface/crypto";
import { expect, spyOn, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateToken } from "./auth.ts";
import { startHost } from "./host.ts";
import { DeviceStore } from "./state/devices.ts";
import { loadHostIdentity } from "./state/host-keys.ts";
import { FakeRelay } from "./testing/fake-relay.ts";
import { HELLO } from "./testing/hc-session.ts";
import { openWsClient } from "./testing/ws-client.ts";

test("a client that reconnects while the host stops is refused", async () => {
  const dir = mkdtempSync(join(tmpdir(), "dh-stop-clients-"));
  const hc = join(dir, "hc");
  // Each connect takes a while to go once its stdin ends, so the host is still stopping when the client comes back.
  writeFileSync(
    hc,
    `#!/bin/sh\n[ "$1" = "--version" ] && echo "hc 0.1.99" && exit 0\nwhile read -r line; do :; done\nsleep 1\n`,
    { mode: 0o755 },
  );
  const token = generateToken();
  const host = await startHost({ listen: { hostname: "127.0.0.1", port: 0 }, token, hc, log: () => undefined });
  try {
    const { socket } = await openWsClient(host.url, token);
    const closed = new Promise<void>((resolve) => {
      socket.addEventListener("close", () => resolve(), { once: true });
    });
    let stopped = false;
    const stopping = host.stop().then(() => (stopped = true));
    await closed;
    await expect(openWsClient(host.url, token)).rejects.toThrow("failed");
    expect(stopped).toBe(false);
    await stopping;
  } finally {
    await host.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test.each([
  ["after", undefined],
  ["with", HELLO],
])(
  "a relay client that says hello %s its handshake while the host stops starts no hc connect",
  async (_when, early) => {
    const dir = mkdtempSync(join(tmpdir(), "dh-stop-relay-"));
    const hc = join(dir, "hc");
    const release = join(dir, "release");
    // Each connect answers "open", and once its stdin ends it stays until it is released, so the stop lasts.
    writeFileSync(
      hc,
      `#!/bin/sh\n[ "$1" = "--version" ] && echo "hc 0.1.99" && exit 0\nwhile read -r line; do case "$line" in *open*) echo "$line";; esac; done\nwhile [ ! -e "${release}" ]; do sleep 0.05; done\n`,
      { mode: 0o755 },
    );
    const identity = loadHostIdentity(dir);
    const phone = generateX25519();
    new DeviceStore(dir).add(phone.publicKey, "phone");
    const relay = new FakeRelay();
    const spawned = spyOn(Bun, "spawn");
    const connects = (): number =>
      spawned.mock.calls.filter(([command]) => Array.isArray(command) && command[0] === hc && command[1] === "connect")
        .length;
    const host = await startHost({
      listen: { hostname: "127.0.0.1", port: 0 },
      token: generateToken(),
      hc,
      stateDir: dir,
      relay: { url: relay.url },
      log: () => undefined,
    });
    const dial = (id: number, sent?: Uint8Array) =>
      secureLink(relay.open(id), {
        role: "initiator",
        hostId: identity.hostId,
        staticKey: rawStaticKey(phone),
        remoteStatic: identity.noise.publicKey,
        early: sent,
      });
    try {
      await relay.answers.next();
      const open = await dial(11);
      const answered = new Promise<void>((resolve) => open.onData(() => resolve()));
      open.send(new TextEncoder().encode('{"jsonrpc":"2.0","id":"open","method":"hello","params":{"framed":true}}\n'));
      await answered;
      const before = connects();
      let stopped = false;
      const stopping = host.stop().then(() => (stopped = true));
      const late = await dial(12, early);
      await new Promise<void>((resolve) => late.onClose(() => resolve()));
      expect(stopped).toBe(false);
      writeFileSync(release, "");
      await stopping;
      expect(connects()).toBe(before);
      expect(before).toBeGreaterThan(0);
    } finally {
      await host.stop();
      await relay.stop();
      spawned.mockRestore();
      rmSync(dir, { recursive: true, force: true });
    }
  },
);
