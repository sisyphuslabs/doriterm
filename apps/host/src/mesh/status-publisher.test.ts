import type { MeshStatus } from "@doriface/protocol";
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

test("a status document that matches the current status needs no publish", async () => {
  const store = { get: () => Promise.resolve({ value: status, version: 1 }) };
  expect(await docMatches(store, () => status, status.self)).toBe(true);
});
