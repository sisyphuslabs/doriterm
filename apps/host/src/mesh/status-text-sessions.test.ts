import { expect, test } from "bun:test";
import { MESH_STATUS_VERSION, type MeshStatus } from "@doriface/protocol";
import { formatMeshStatus } from "./status-text.ts";

const status: MeshStatus = {
  v: MESH_STATUS_VERSION,
  meshId: "m".repeat(26),
  self: "a".repeat(26),
  generation: 1,
  sync: "ok",
  stuck: [],
  members: [],
  revoked: [],
  removed: [],
  notices: [],
  pending: [],
  budget: { waiting: 0, halvedUntil: null },
};

test("mesh status prints the relay sessions by class when the host reports them (#3488)", () => {
  expect(formatMeshStatus(status)).not.toContain("relay sessions");
  expect(formatMeshStatus({ ...status, sessions: { devices: 3, peers: 28, other: 1 } })).toContain(
    "relay sessions: 32 of 32 active (3 devices, 28 mesh peers, 1 other)",
  );
});
