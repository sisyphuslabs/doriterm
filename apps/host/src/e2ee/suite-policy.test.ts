import { type ClientHello, CloseCode, generateX25519, SessionKind } from "@doriface/crypto";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HybridDevices } from "../state/hybrid-devices.ts";
import { rememberSuite, suiteRefusal } from "./suite-policy.ts";

const device = generateX25519().publicKey;
const other = generateX25519().publicKey;
let dir: string;
let devices: HybridDevices;

const hello = (kind: SessionKind, suite: ClientHello["suite"], key = device): ClientHello => ({
  kind,
  remoteStatic: key,
  name: undefined,
  stream: undefined,
  suite,
});

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "dh-suite-policy-"));
  devices = new HybridDevices(dir);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("the hybrid devices", () => {
  test("are remembered across stores, once each", () => {
    expect(devices.has(device)).toBe(false);
    devices.add(device);
    devices.add(device);
    const reread = new HybridDevices(dir);
    expect([reread.has(device), reread.has(other)]).toEqual([true, false]);
    expect(reread.size()).toBe(1);
    reread.clear();
    expect([reread.has(device), reread.size(), new HybridDevices(dir).size()]).toEqual([false, 0, 0]);
  });
});

describe("refusing an X25519 kind", () => {
  test("nothing is refused without a policy, or for a hybrid hello", () => {
    expect(suiteRefusal(hello(SessionKind.Session, "x25519"), undefined)).toBeUndefined();
    devices.add(device);
    expect(suiteRefusal(hello(SessionKind.Session, "hybrid"), { requireHybrid: true, devices })).toBeUndefined();
  });

  test("from a device that went hybrid: refused with 4401, while another device is not", () => {
    devices.add(device);
    const policy = { requireHybrid: false, devices };
    expect(suiteRefusal(hello(SessionKind.Session, "x25519"), policy)).toMatchObject({
      accept: false,
      closeCode: CloseCode.UnknownDevice,
    });
    expect(suiteRefusal(hello(SessionKind.PairLink, "x25519"), policy)).toMatchObject({ accept: false });
    expect(suiteRefusal(hello(SessionKind.Session, "x25519", other), policy)).toBeUndefined();
  });

  test("with the require switch on: every X25519 kind is refused, sessions and pairings alike", () => {
    const policy = { requireHybrid: true, devices };
    for (const kind of [SessionKind.Session, SessionKind.PairCode, SessionKind.PairLink]) {
      expect(suiteRefusal(hello(kind, "x25519", other), policy)).toMatchObject({
        accept: false,
        closeCode: CloseCode.UnknownDevice,
      });
    }
  });
  test("with signed rollback on: X25519 is accepted even from a hybrid device, and hybrid sessions are not remembered", () => {
    devices.add(device);
    const policy = { requireHybrid: false, rollbackPq: true, devices };
    expect(suiteRefusal(hello(SessionKind.Session, "x25519", device), policy)).toBeUndefined();
    rememberSuite({ suite: "hybrid", remoteStatic: other }, policy);
    expect(devices.has(other)).toBe(false);
  });
});

describe("remembering a hybrid session", () => {
  test("marks the device of a hybrid session, and never of an X25519 one", () => {
    const policy = { requireHybrid: false, devices };
    rememberSuite({ suite: undefined, remoteStatic: other }, policy);
    rememberSuite({ suite: "hybrid", remoteStatic: device }, policy);
    expect([devices.has(device), devices.has(other)]).toEqual([true, false]);
  });
});
