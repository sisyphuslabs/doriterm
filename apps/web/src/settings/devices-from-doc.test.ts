import { PAIRED_DEVICES_DOC } from "@doriface/protocol";
import { expect, test } from "bun:test";
import { devicesFromDoc } from "./paired-devices.ts";

const reading = (value: unknown) => async (name: string) => {
  expect(name).toBe(PAIRED_DEVICES_DOC);
  return value;
};

test("a client with no desktop shell lists the host's paired devices from its document (#2002)", async () => {
  const doc = {
    v: 1,
    self: "host-1",
    devices: [{ name: "Pixel", id: "A1B2C3", pairedAt: "2026-12-01T09:00:00.000Z" }],
  };
  expect(await devicesFromDoc(reading(doc))).toEqual({
    state: "listed",
    devices: [{ name: "Pixel", id: "A1B2C3", pairedAt: "2026-12-01T09:00:00.000Z" }],
  });
});

test("a host that has not written the document yet reads as unavailable, not as no devices", async () => {
  expect(await devicesFromDoc(reading(null))).toEqual({
    state: "unavailable",
    reason: "This computer's host has not listed its paired devices yet.",
  });
});
