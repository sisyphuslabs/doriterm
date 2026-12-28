import { type MeshStatus, PAIRED_DEVICES_DOC } from "@doriface/protocol";
import { expect, test } from "bun:test";
import { meshFixture } from "../testing/mesh-fixture.ts";
import { meshStatus } from "./status.ts";
import { docMatches } from "./status-publisher.ts";

const NOW = new Date("2026-11-03T12:00:00.000Z");
const status: MeshStatus = meshStatus(meshFixture(NOW).sources, NOW);

test("a failed status document check does not count as already published", async () => {
  const failing = { get: () => Promise.reject(new Error("core unavailable")) };
  expect(await docMatches(failing, () => status, status.self)).toBe(false);
});

const holding = (value: unknown) => ({ get: async () => ({ value: value as never, version: 1 }) });

test("a list of paired devices that another client rewrote is seen as changed, and the host's own as right", async () => {
  const own = { v: 1, self: "me", devices: [], recent: [] } as const;
  expect(await docMatches(holding(own), () => own, "me", PAIRED_DEVICES_DOC)).toBe(true);
  expect(await docMatches(holding({ ...own, recent: [{ id: "p1" }] }), () => own, "me", PAIRED_DEVICES_DOC)).toBe(
    false,
  );
  expect(await docMatches(holding(null), () => own, "me", PAIRED_DEVICES_DOC)).toBe(false);
});

test("a status document that matches the current status needs no publish", async () => {
  const store = { get: () => Promise.resolve({ value: status, version: 1 }) };
  expect(await docMatches(store, () => status, status.self)).toBe(true);
});
