import { generateX25519 } from "@doriface/crypto";
import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { machine, MeshFixture } from "../testing/mesh-history.ts";
import { APP_FILE, DEVICES_FILE, DeviceStore } from "./devices.ts";
import { noPassReason, passFor, UNASKED_WAYS } from "./first-device.ts";
import { loadHostIdentity } from "./host-keys.ts";
import { MeshStore } from "./mesh.ts";

const dirs: string[] = [];
const scratch = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "dh-first-"));
  dirs.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const waysThatPass = (dir: string): readonly string[] =>
  UNASKED_WAYS.filter((way) => passFor(way, new DeviceStore(dir), new MeshStore(dir, { log: () => {} })) !== undefined);
const write = (dir: string, file: string, value: unknown): void =>
  writeFileSync(join(dir, file), typeof value === "string" ? value : JSON.stringify(value), { mode: 0o600 });
const pair = (dir: string) => new DeviceStore(dir).add(generateX25519().publicKey, "phone");
/** A mesh of this host, with another machine when `members` is 2. */
const mesh = (dir: string, members: 1 | 2): void => {
  const fixture = new MeshFixture(dir, machine("studio"));
  if (members === 2) fixture.admit(fixture.founder, machine("laptop"));
};
const devicesOf = (dir: string) => JSON.parse(readFileSync(join(dir, DEVICES_FILE), "utf8"));

describe("an invite asks nobody only while it is certain that nothing is connected to this host", () => {
  test.each<[string, (dir: string) => void]>([
    ["a new host", () => undefined],
    ["a host that ran before any device came", (dir) => void loadHostIdentity(dir)],
    ["a host whose only device was disconnected", (dir) => void new DeviceStore(dir).revoke(pair(dir).clientStaticPub)],
    ["a host alone in its mesh", (dir) => mesh(dir, 1)],
    [
      "a host whose only other machine was disconnected",
      (dir) => {
        const fixture = new MeshFixture(dir, machine("studio"));
        const laptop = machine("laptop");
        fixture.admit(fixture.founder, laptop);
        fixture.revoke(fixture.founder, laptop);
        expect(fixture.store.joinLog.standing(new Date())).toHaveLength(1);
      },
    ],
  ])("%s", (_, prepare) => {
    const dir = scratch();
    prepare(dir);
    expect(waysThatPass(dir)).toEqual([...UNASKED_WAYS]);
  });

  test.each<[string, (dir: string) => void]>([
    ["a paired device", (dir) => void pair(dir)],
    ["another member of the mesh", (dir) => mesh(dir, 2)],
    ["an app that uses it and is in no record", (dir) => new DeviceStore(dir).noteApp()],
    ["a note about the app that cannot be read", (dir) => write(dir, APP_FILE, "{ not json")],
    ["a note about the app in another format", (dir) => write(dir, APP_FILE, { version: 2 })],
    [
      "a host that ran and has no note about the app, as after an update",
      (dir) => {
        loadHostIdentity(dir);
        rmSync(join(dir, APP_FILE));
      },
    ],
    ["a list of devices that cannot be read", (dir) => write(dir, DEVICES_FILE, "{ not json")],
    ["a list of devices in another format", (dir) => write(dir, DEVICES_FILE, { version: 2, devices: [] })],
    ["a damaged entry in the list", (dir) => write(dir, DEVICES_FILE, { version: 1, devices: [{ name: "phone" }] })],
    [
      "a list that is gone from a host that ran",
      (dir) => {
        loadHostIdentity(dir);
        rmSync(join(dir, DEVICES_FILE));
      },
    ],
    [
      "a list without a device whose pairing it tells of",
      (dir) => {
        pair(dir);
        write(dir, DEVICES_FILE, { ...devicesOf(dir), devices: [] });
      },
    ],
    [
      "damaged pairings beside an empty list",
      (dir) => write(dir, DEVICES_FILE, { version: 1, devices: [], recent: [7] }),
    ],
    ["a mesh record that cannot be read", (dir) => write(dir, "mesh.json", "{ not json")],
    [
      "a mesh record without the admission of a machine that is told of",
      (dir) => {
        const fixture = new MeshFixture(dir, machine("studio"));
        const before = readFileSync(join(dir, "mesh.json"));
        fixture.admit(fixture.founder, machine("laptop"));
        writeFileSync(join(dir, "mesh.json"), before);
      },
    ],
    [
      "a mesh record that is gone while a join is told of",
      (dir) => {
        mesh(dir, 2);
        rmSync(join(dir, "mesh.json"));
        write(dir, "mesh-joins.json", { version: 1, joins: [7] });
      },
    ],
  ])("%s: every way asks but mesh pair --auto, whose owner runs it for each machine", (_, prepare) => {
    const dir = scratch();
    prepare(dir);
    expect(waysThatPass(dir)).toEqual(["script-machine"]);
  });
});

const pass = (dir: string) => passFor("script-device", new DeviceStore(dir), undefined);

const reason = (prepare: (dir: string) => void): string => {
  const dir = scratch();
  prepare(dir);
  return noPassReason(new DeviceStore(dir), new MeshStore(dir, { log: () => {} }));
};

test("a refused script is told what stands in its way, and that nobody can tell when nobody can", () => {
  expect(reason((dir) => void pair(dir))).toStartWith("a device is paired with this host already");
  expect(reason((dir) => mesh(dir, 2))).toStartWith("a device is paired with this host already");
  expect(reason((dir) => new DeviceStore(dir).noteApp())).toStartWith("the Doriterm app uses this host");
  expect(reason((dir) => write(dir, DEVICES_FILE, "{ not json"))).toStartWith("this host cannot tell whether");
});

describe("a device nobody is asked about is decided on as it is stored", () => {
  test("the decision and the entry are one step for every other process", () => {
    const dir = scratch();
    let others: true | undefined = true;
    const stored = new DeviceStore(dir).addUnasked(generateX25519().publicKey, "phone", () => {
      others = new DeviceStore(dir).whileFree(() => true);
      return pass(dir);
    });
    expect([stored?.name, others]).toEqual(["phone", undefined]);
  });

  test("without a pass, and while another process writes, nothing is stored", () => {
    const dir = scratch();
    const store = new DeviceStore(dir);
    const add = () => store.addUnasked(generateX25519().publicKey, "phone", () => pass(dir));
    expect(store.whileFree(() => [add()])).toEqual([undefined]);
    expect(store.list()).toEqual([]);
    expect(add()?.name).toBe("phone");
    expect(add()).toBeUndefined();
    expect(store.list()).toHaveLength(1);
  });
});
