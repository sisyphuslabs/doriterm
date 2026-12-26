import {
  CloseCode,
  generateX25519,
  type InitiatorOptions,
  pinAfter,
  rawStaticKey,
  readSuiteRecord,
  secureLink,
  SecureLinkError,
  type SecureSession,
  suiteFor,
} from "@doriface/crypto";
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateToken } from "./auth.ts";
import { type Host, startHost } from "./host.ts";
import { DeviceStore } from "./state/devices.ts";
import { loadHostIdentity } from "./state/host-keys.ts";
import { HybridDevices } from "./state/hybrid-devices.ts";
import { SocketClosedError } from "./testing/e2ee-client.ts";
import { createHcSession, type HcSession } from "./testing/hc-session.ts";

setDefaultTimeout(30_000);
const device = generateX25519();
let stateDir: string;
let session: HcSession;
let host: Host | undefined;

async function start(options: { readonly requirePq?: boolean; readonly rollbackPq?: boolean } = {}): Promise<void> {
  host = await startHost({
    listen: { hostname: "127.0.0.1", port: 0 },
    token: generateToken(),
    hc: session.hc,
    session: session.name,
    env: session.env,
    stateDir,
    lanListen: { hostname: "127.0.0.1", port: 0 },
    ...options,
    log: () => undefined,
  });
}

async function stopHost(): Promise<void> {
  if (host === undefined) return;
  await host.stop();
  host = undefined;
}

const lanUrl = (): string => {
  const url = host?.e2ee?.lanUrls[0];
  if (url === undefined) throw new Error("the host has no LAN listener");
  return url;
};
const suiteUrl = (e2eeUrl: string): string => e2eeUrl.replace("ws://", "http://").replace("/v1/e2ee", "/v1/suite");

async function dial(options: Pick<InitiatorOptions, "suite">): Promise<SecureSession> {
  const socket = new WebSocket(lanUrl());
  socket.binaryType = "arraybuffer";
  await new Promise<void>((resolve) => socket.addEventListener("open", () => resolve(), { once: true }));
  const identity = loadHostIdentity(stateDir);
  return secureLink(
    {
      send: (bytes) => socket.send(bytes),
      onData(listener) {
        const handle = (event: MessageEvent<unknown>): void => {
          if (event.data instanceof ArrayBuffer) listener(new Uint8Array(event.data));
        };
        socket.addEventListener("message", handle);
        return () => socket.removeEventListener("message", handle);
      },
      onClose(listener) {
        const handle = (event: CloseEvent): void => listener(new SocketClosedError(event.code, event.reason));
        socket.addEventListener("close", handle);
        return () => socket.removeEventListener("close", handle);
      },
      close: (code, reason) => socket.close(code, reason),
    },
    {
      role: "initiator",
      hostId: identity.hostId,
      staticKey: rawStaticKey(device),
      remoteStatic: identity.noise.publicKey,
      ...options,
    },
  );
}

async function refusedCode(attempt: Promise<unknown>): Promise<number | undefined> {
  const error = await attempt.then(
    () => undefined,
    (reason: unknown) => reason,
  );
  if (!(error instanceof SecureLinkError)) throw new Error(`expected a refusal, got ${String(error)}`);
  return error.code;
}

beforeEach(() => {
  stateDir = mkdtempSync(join(tmpdir(), "dh-suite-rollback-"));
  session = createHcSession("doriface-rollback-test");
  new DeviceStore(stateDir).add(device.publicKey, "laptop");
});

afterEach(async () => {
  await stopHost();
  await session.dispose();
  rmSync(stateDir, { recursive: true, force: true });
});

describe("signed host PQ rollback (--rollback-pq)", () => {
  test("unpins a pinned client over its hybrid dial, accepts X25519 during rollback, and re-pins cleanly once hybrid returns", async () => {
    await start();
    const { hostId } = loadHostIdentity(stateDir);
    let pin: Uint8Array | undefined;

    const first = await dial({ suite: suiteFor(pin, hostId, Date.now()) });
    pin = pinAfter(pin, first.suiteRecord, hostId).record;
    expect(pin).toBeDefined();
    first.close();

    const pinnedHybrid = await dial({ suite: suiteFor(pin, hostId, Date.now()) });
    expect(pinnedHybrid.suite).toBe("hybrid");
    pinnedHybrid.close();
    expect(await refusedCode(dial({ suite: { kind: "opt-in" } }))).toBe(CloseCode.UnknownDevice);

    await stopHost();
    await start({ rollbackPq: true });

    const served = new Uint8Array(await (await fetch(suiteUrl(lanUrl()))).arrayBuffer());
    const parsedRollback = readSuiteRecord(served, { hostId });
    expect(parsedRollback.ok && parsedRollback.record.seq).toBe(2);
    expect(parsedRollback.ok && parsedRollback.record.suites).toEqual({ x25519: true, hybrid: false });

    const lastHybrid = await dial({ suite: suiteFor(pin, hostId, Date.now()) });
    expect(lastHybrid.suite).toBe("hybrid");
    const afterRollback = pinAfter(pin, lastHybrid.suiteRecord, hostId);
    expect(afterRollback).toEqual({ record: undefined, changed: true });
    pin = afterRollback.record;
    lastHybrid.close();

    const duringRollback = await dial({ suite: suiteFor(pin, hostId, Date.now()) });
    expect(duringRollback.suite).toBeUndefined();
    expect(pinAfter(pin, duringRollback.suiteRecord, hostId)).toEqual({ record: undefined, changed: false });
    duringRollback.close();

    await stopHost();
    await start();

    const repinDial = await dial({ suite: suiteFor(pin, hostId, Date.now()) });
    const afterRepin = pinAfter(pin, repinDial.suiteRecord, hostId);
    expect(afterRepin.changed).toBe(true);
    pin = afterRepin.record;
    repinDial.close();

    const hybridAgain = await dial({ suite: suiteFor(pin, hostId, Date.now()) });
    expect(hybridAgain.suite).toBe("hybrid");
    hybridAgain.close();
    expect(await refusedCode(dial({ suite: { kind: "opt-in" } }))).toBe(CloseCode.UnknownDevice);
  });

  test("rejects combining requirePq and rollbackPq without clearing HybridDevices", async () => {
    const tracked = new HybridDevices(stateDir);
    tracked.add(device.publicKey);
    await expect(start({ requirePq: true, rollbackPq: true })).rejects.toThrow(
      "--require-pq cannot be combined with --rollback-pq",
    );
    expect(new HybridDevices(stateDir).has(device.publicKey)).toBe(true);
  });
});
