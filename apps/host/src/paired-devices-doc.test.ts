import { type JsonValue, PAIRED_DEVICES_DOC, parsePairedDevicesDoc } from "@doriface/protocol";
import { expect, test } from "bun:test";
import { pairedDevicesDoc } from "./device-surface.ts";
import { type DocStore, publishPairedDevices } from "./mesh/status-doc.ts";

const PHONE = {
  clientStaticPub: "pXmNq3W6bJ0yHk2cZtR8sV1uA4dLgE9fOiYw5Tn7KCc",
  name: "Pixel",
  pairedAt: "2026-12-01T09:00:00.000Z",
};

class Docs implements DocStore {
  value: JsonValue = null;
  version = 0;
  async get(name: string) {
    expect(name).toBe(PAIRED_DEVICES_DOC);
    return { value: this.value, version: this.version };
  }
  async set(name: string, value: JsonValue, version: number) {
    expect(name).toBe(PAIRED_DEVICES_DOC);
    expect(version).toBe(this.version);
    this.value = value;
    this.version += 1;
    return { version: this.version };
  }
}

test("the host writes its paired devices as the loopback list shows them, with no key, and readers parse it (#2002)", async () => {
  const docs = new Docs();
  const doc = pairedDevicesDoc("host-1", { list: () => [PHONE], recent: () => [] });
  expect(await publishPairedDevices(docs, () => doc, "host-1")).toBe("written");
  const read = parsePairedDevicesDoc(docs.value);
  expect(read?.self).toBe("host-1");
  expect(read?.devices.map(({ name, pairedAt }) => ({ name, pairedAt }))).toEqual([
    { name: "Pixel", pairedAt: "2026-12-01T09:00:00.000Z" },
  ]);
  expect(read?.devices[0]?.id).toMatch(/^[0-9A-F]+$/);
  expect(JSON.stringify(docs.value)).not.toContain(PHONE.clientStaticPub);
  // The same list again writes nothing.
  expect(await publishPairedDevices(docs, () => doc, "host-1")).toBe("unchanged");
});

test("a revoked device leaves the document on the next publish", async () => {
  const docs = new Docs();
  let devices = [PHONE];
  const current = () => pairedDevicesDoc("host-1", { list: () => devices, recent: () => [] });
  await publishPairedDevices(docs, current, "host-1");
  devices = [];
  expect(await publishPairedDevices(docs, current, "host-1")).toBe("written");
  expect(parsePairedDevicesDoc(docs.value)?.devices).toEqual([]);
});

test("the pairings of the last 7 days are in it, a disconnected device's too, and a host before them names none", () => {
  const paired = {
    id: "p1",
    kind: "agent" as const,
    name: "claude",
    fingerprint: "3FA9 4C0E 7B21 D855 9E10 0A2B 44C1 9F3E 5D6A 7788",
    pairedAt: "2026-12-01T09:00:00.000Z",
  };
  const doc = pairedDevicesDoc("host-1", { list: () => [], recent: () => [paired] });
  expect(parsePairedDevicesDoc(JSON.parse(JSON.stringify(doc)))).toEqual({
    v: 1,
    self: "host-1",
    devices: [],
    recent: [{ ...paired, unasked: false }],
  });
  expect(parsePairedDevicesDoc({ v: 1, self: "host-1", devices: [] })?.recent).toEqual([]);
});

test("a document in another form reads as none", () => {
  expect(parsePairedDevicesDoc(null)).toBeUndefined();
  expect(parsePairedDevicesDoc({ v: 2, self: "h", devices: [] })).toBeUndefined();
  expect(parsePairedDevicesDoc({ v: 1, self: "h", devices: [{ name: "x" }] })).toBeUndefined();
});
