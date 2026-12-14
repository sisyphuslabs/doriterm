import {
  type ClientSuite,
  CloseCode,
  encodeSuiteRecord,
  generateHostIdentity,
  generateX25519,
  type HostSuite,
  kemKeygen,
  rawStaticKey,
  readSuiteRecord,
  secureLink,
  type SecureSession,
} from "@doriface/crypto";
import { memoryLinkPair } from "@doriface/crypto/testing";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SuitePins } from "./suite-pins.ts";

const DAY = 86_400_000;
const T0 = 1_800_000_000_000;
const host = generateHostIdentity();
const device = generateX25519();
const kemOne = kemKeygen();
const kemTwo = kemKeygen();
let dir: string;

const recordFor = (kemKey: Uint8Array, seq: number, hybrid = true): Uint8Array =>
  encodeSuiteRecord(
    {
      hostId: host.hostId,
      seq,
      issuedAt: T0,
      expiresAt: T0 + 30 * DAY,
      suites: { x25519: true, hybrid },
      requireHybrid: false,
      kemKey,
    },
    host.sign.secretKey,
  );

/** A host behind a fresh in-memory link per dial; `offered` records what each dial asked for. */
function hostWith(suite: HostSuite | undefined) {
  const offered: ClientSuite[] = [];
  const attempt = async (asked: ClientSuite): Promise<SecureSession> => {
    offered.push(asked);
    const [clientEnd, hostEnd] = memoryLinkPair();
    void secureLink(hostEnd, {
      role: "responder",
      hostId: host.hostId,
      staticKey: rawStaticKey(host.noise),
      authorize: () => ({ accept: true }),
      suite,
    }).catch(() => undefined);
    return secureLink(clientEnd, {
      role: "initiator",
      hostId: host.hostId,
      staticKey: rawStaticKey(device),
      remoteStatic: host.noise.publicKey,
      suite: asked,
    });
  };
  return { offered, attempt };
}

const pins = (): SuitePins => new SuitePins(dir, { now: () => T0 });
const dialed = (secure: SecureSession): SecureSession => secure;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "dh-suite-pins-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("this machine's pins", () => {
  test("an unpinned host is dialed with the opt-in, and its record becomes the pin; the next dial is session-pq", async () => {
    const record = recordFor(kemOne.publicKey, 1);
    const reached = hostWith({ record, kemKeys: [kemOne] });
    const first = await pins().dial(host.hostId, reached.attempt, dialed);
    expect(first.suite).toBeUndefined();
    expect(pins().get(host.hostId)).toEqual(record);
    if (process.platform !== "win32") expect(statSync(join(dir, "suite-pins.json")).mode & 0o777).toBe(0o600);
    const second = await pins().dial(host.hostId, reached.attempt, dialed);
    expect(second.suite).toBe("hybrid");
    expect(reached.offered).toEqual([{ kind: "opt-in" }, { kind: "hybrid", kemKey: kemOne.publicKey }]);
  });

  test("after the host rotated its key: 4414, then session-pq-eph once, and the new record becomes the pin", async () => {
    await pins().dial(
      host.hostId,
      hostWith({ record: recordFor(kemOne.publicKey, 1), kemKeys: [kemOne] }).attempt,
      dialed,
    );
    const rotated = recordFor(kemTwo.publicKey, 2);
    const reached = hostWith({ record: rotated, kemKeys: [kemTwo] });
    const secure = await pins().dial(host.hostId, reached.attempt, dialed);
    expect(secure.suite).toBe("hybrid");
    expect(reached.offered).toEqual([{ kind: "hybrid", kemKey: kemOne.publicKey }, { kind: "hybrid" }]);
    expect(pins().get(host.hostId)).toEqual(rotated);
  });

  test("a pinned host that dropped the hybrid kinds is never dialed with X25519: the dial fails instead", async () => {
    await pins().dial(
      host.hostId,
      hostWith({ record: recordFor(kemOne.publicKey, 1), kemKeys: [kemOne] }).attempt,
      dialed,
    );
    const old = hostWith(undefined);
    await expect(pins().dial(host.hostId, old.attempt, dialed)).rejects.toMatchObject({
      code: CloseCode.CryptoFailure,
    });
    expect(old.offered).toEqual([{ kind: "hybrid", kemKey: kemOne.publicKey }]);
    expect(pins().get(host.hostId)).toEqual(recordFor(kemOne.publicKey, 1));
  });

  test("the host's signed rollback unpins it; a record another host signed pins nothing", async () => {
    await pins().dial(
      host.hostId,
      hostWith({ record: recordFor(kemOne.publicKey, 1), kemKeys: [kemOne] }).attempt,
      dialed,
    );
    const rollback = recordFor(kemOne.publicKey, 2, false);
    expect(readSuiteRecord(rollback, { hostId: host.hostId }).ok).toBe(true);
    await pins().dial(host.hostId, hostWith({ record: rollback, kemKeys: [kemOne] }).attempt, dialed);
    expect(pins().get(host.hostId)).toBeUndefined();
    const other = generateHostIdentity();
    const foreign = encodeSuiteRecord(
      {
        hostId: other.hostId,
        seq: 9,
        issuedAt: T0,
        expiresAt: T0 + DAY,
        suites: { x25519: true, hybrid: true },
        requireHybrid: false,
        kemKey: kemOne.publicKey,
      },
      other.sign.secretKey,
    );
    await pins().dial(host.hostId, hostWith({ record: foreign, kemKeys: [kemOne] }).attempt, dialed);
    expect(pins().get(host.hostId)).toBeUndefined();
  });

  test.each(["{not json", '{"version":2,"pins":{}}', `{"version":1,"pins":{"${host.hostId}":1}}`])(
    "a pins file that does not read (%s) fails closed: nothing is dialed and the file is left as it was",
    async (stored) => {
      const path = join(dir, "suite-pins.json");
      writeFileSync(path, stored, { mode: 0o600 });
      const { offered, attempt } = hostWith({ record: recordFor(kemOne.publicKey, 1), kemKeys: [kemOne] });
      await expect(pins().dial(host.hostId, attempt, dialed)).rejects.toThrow();
      expect(offered).toEqual([]);
      expect(readFileSync(path, "utf8")).toBe(stored);
    },
  );
});
