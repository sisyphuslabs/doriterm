import {
  CloseCode,
  generateX25519,
  type InitiatorOptions,
  rawStaticKey,
  readSuiteRecord,
  secureLink,
  SecureLinkError,
  type SecureSession,
} from "@doriface/crypto";
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { chmodSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateToken } from "./auth.ts";
import { type Host, startHost } from "./host.ts";
import { DeviceStore } from "./state/devices.ts";
import { loadHostIdentity } from "./state/host-keys.ts";
import { SocketClosedError } from "./testing/e2ee-client.ts";
import { createHcSession, type HcSession } from "./testing/hc-session.ts";

// A host with a state directory publishes its suite record (contract v1.14): served at /v1/suite, handed to a client
// that opted in, and the key of a hybrid session; and an X25519 kind is refused once its device has gone hybrid.
setDefaultTimeout(30_000);
const device = generateX25519();
let stateDir: string;
let session: HcSession;
let host: Host;

async function start(requirePq = false, log: (line: string) => void = () => undefined): Promise<void> {
  host = await startHost({
    listen: { hostname: "127.0.0.1", port: 0 },
    token: generateToken(),
    hc: session.hc,
    session: session.name,
    env: session.env,
    stateDir,
    lanListen: { hostname: "127.0.0.1", port: 0 },
    requirePq,
    log,
  });
}

const lanUrl = (): string => {
  const url = host.e2ee?.lanUrls[0];
  if (url === undefined) throw new Error("the host has no LAN listener");
  return url;
};
const suiteUrl = (e2eeUrl: string): string => e2eeUrl.replace("ws://", "http://").replace("/v1/e2ee", "/v1/suite");

/** Dials the LAN listener as `device`; resolves with the session and every message the host sent before it. */
async function dial(
  options: Pick<InitiatorOptions, "suite">,
): Promise<{ readonly secure: SecureSession; readonly received: Uint8Array[] }> {
  const socket = new WebSocket(lanUrl());
  socket.binaryType = "arraybuffer";
  const received: Uint8Array[] = [];
  socket.addEventListener("message", (event: MessageEvent<unknown>) => {
    if (event.data instanceof ArrayBuffer) received.push(new Uint8Array(event.data));
  });
  await new Promise<void>((resolve) => socket.addEventListener("open", () => resolve(), { once: true }));
  const identity = loadHostIdentity(stateDir);
  const secure = await secureLink(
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
  return { secure, received };
}

async function refusedCode(attempt: Promise<unknown>): Promise<number | undefined> {
  const error = await attempt.then(
    () => undefined,
    (reason: unknown) => reason,
  );
  if (!(error instanceof SecureLinkError)) throw new Error(`expected a refusal, got ${String(error)}`);
  return error.code;
}

async function servedRecord(url: string): Promise<Uint8Array> {
  const response = await fetch(url);
  expect([response.status, response.headers.get("content-type")]).toEqual([200, "application/octet-stream"]);
  return new Uint8Array(await response.arrayBuffer());
}

beforeEach(() => {
  stateDir = mkdtempSync(join(tmpdir(), "dh-suite-host-"));
  session = createHcSession("doriface-suite-test");
  new DeviceStore(stateDir).add(device.publicKey, "phone");
});

afterEach(async () => {
  await host.stop();
  await session.dispose();
  rmSync(stateDir, { recursive: true, force: true });
});

describe("a host that publishes a suite record", () => {
  test("serves it at /v1/suite on the LAN and the loopback listener, signed for its own hostId", async () => {
    await start();
    const lan = await servedRecord(suiteUrl(lanUrl()));
    const loopback = await servedRecord(suiteUrl(host.e2ee?.url ?? ""));
    expect(loopback).toEqual(lan);
    expect(readSuiteRecord(lan, { hostId: loadHostIdentity(stateDir).hostId }).ok).toBe(true);
  });

  test("answers a client that did not opt in as before: no record, a reply within the old 304-byte bound", async () => {
    await start();
    const { secure, received } = await dial({});
    expect([secure.suite, secure.suiteRecord]).toEqual([undefined, undefined]);
    expect(received[0]?.byteLength).toBeLessThanOrEqual(304);
    secure.close();
  });

  test("hands an opted-in client the record it serves, and a hybrid dial with that record's key is hybrid", async () => {
    await start();
    const served = await servedRecord(suiteUrl(lanUrl()));
    const optIn = await dial({ suite: { kind: "opt-in" } });
    expect(optIn.secure.suiteRecord).toEqual(served);
    optIn.secure.close();
    const record = readSuiteRecord(served, { hostId: loadHostIdentity(stateDir).hostId });
    if (!record.ok) throw new Error(record.reason);
    const hybrid = await dial({ suite: { kind: "hybrid", kemKey: record.record.kemKey } });
    expect([hybrid.secure.suite, hybrid.secure.suiteRecord]).toEqual(["hybrid", served]);
    hybrid.secure.close();
  });

  test("once a device has gone hybrid, an X25519 dial from it is refused with 4401, and a hybrid one still works", async () => {
    await start();
    const first = await dial({ suite: { kind: "hybrid" } });
    expect(first.secure.suite).toBe("hybrid");
    first.secure.close();
    expect(await refusedCode(dial({ suite: { kind: "opt-in" } }))).toBe(CloseCode.UnknownDevice);
    expect(await refusedCode(dial({}))).toBe(CloseCode.UnknownDevice);
    const again = await dial({ suite: { kind: "hybrid" } });
    expect(again.secure.suite).toBe("hybrid");
    again.secure.close();
  });

  test("started with the require switch, it refuses every X25519 dial and says so in its record", async () => {
    await start(true);
    expect(await refusedCode(dial({}))).toBe(CloseCode.UnknownDevice);
    const served = await servedRecord(suiteUrl(lanUrl()));
    const record = readSuiteRecord(served, { hostId: loadHostIdentity(stateDir).hostId });
    expect(record.ok && record.record.requireHybrid).toBe(true);
    const hybrid = await dial({ suite: { kind: "hybrid" } });
    expect(hybrid.secure.suite).toBe("hybrid");
    hybrid.secure.close();
  });

  test.skipIf(process.platform === "win32")(
    "a host whose key file is refused publishes no record: 404 on every /v1/suite, one log line, X25519 unchanged",
    async () => {
      await start();
      await servedRecord(suiteUrl(lanUrl()));
      await host.stop();
      chmodSync(join(stateDir, "suite-keys.json"), 0o644);
      const lines: string[] = [];
      await start(false, (line) => lines.push(line));
      const statuses = await Promise.all([1, 2, 3].map(async () => (await fetch(suiteUrl(lanUrl()))).status));
      expect(statuses).toEqual([404, 404, 404]);
      const plain = await dial({});
      expect(plain.secure.suiteRecord).toBeUndefined();
      plain.secure.close();
      expect(await refusedCode(dial({ suite: { kind: "hybrid" } }))).toBe(CloseCode.CryptoFailure);
      expect(lines.filter((line) => line.includes("suite keys unavailable"))).toHaveLength(1);
    },
  );
});
