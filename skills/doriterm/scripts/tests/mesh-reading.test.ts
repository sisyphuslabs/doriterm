import { describe, expect, test } from "bun:test";
import { DoritermError } from "../src/errors.ts";
import { fingerprintOf, hostIdOf, meshApi, parseMeshStatus } from "../src/mesh.ts";

const HOST_ID_VECTOR = "mmg42klgyqzwneiskrelxms3j4";
const FINGERPRINT_VECTOR = "630D CD29 66C4 3366 9112 5448 BBB2 5B4F F412 A49C";

describe("reading the mesh", () => {
  test("the member whose id is this host's is marked self, and absent optional fields stay undefined", () => {
    const status = parseMeshStatus({
      v: 1,
      meshId: "mesh1",
      self: "h1",
      sync: "ok",
      members: [
        { hostId: "h1", name: "mini", line: "self", admittedBy: null, lineReason: null, owed: 0 },
        {
          hostId: "h2",
          name: "air",
          line: "unreachable",
          lineReason: "timed out",
          owed: 4,
          admittedBy: "h1",
        },
      ],
      revoked: [{ hostId: "h3", name: "old", reason: "revoke", at: "2026-11-12T02:58:33Z" }],
      pending: [{}],
    });

    expect(
      status.members.map((each) => [
        each.name,
        each.self,
        each.lineReason,
        each.owed,
        each.admittedBy,
      ]),
    ).toEqual([
      ["mini", true, undefined, 0, undefined],
      ["air", false, "timed out", 4, "mini"],
    ]);
    expect(status.revoked.map((each) => each.name)).toEqual(["old"]);
    expect(status.pending).toBe(1);
  });

  test("hostId and fingerprint match the host's own encoding (vectors from @doriface/crypto)", () => {
    const key = new Uint8Array(32).map((_, index) => index);

    expect(hostIdOf(key)).toBe(HOST_ID_VECTOR);
    expect(fingerprintOf(key)).toBe(FINGERPRINT_VECTOR);
  });

  test("a host that cannot read its mesh state is reported with its own reason", () => {
    const why = "mesh state unreadable: /home/me/mesh.json (JSON Parse error); fix or remove it";
    const read = (): unknown => {
      try {
        return parseMeshStatus({ unreadable: why });
      } catch (error) {
        return error instanceof DoritermError ? [error.code, error.message] : error;
      }
    };

    expect(read()).toEqual(["host_unreadable", expect.stringContaining(why)]);
  });

  test("a member admitted by a member with no name shows that member's hostId", () => {
    const status = parseMeshStatus({
      meshId: "mesh1",
      self: "h1",
      members: [
        { hostId: "h1", name: null, line: "self" },
        { hostId: "h2", name: "beta", line: "connected", admittedBy: "h1" },
      ],
    });

    expect(status.members.map((each) => each.admittedBy)).toEqual([undefined, "h1"]);
  });
});

test("a hostId names its machine even when another member carries it as a name", async () => {
  const sent: unknown[] = [];
  const mesh = meshApi(
    async (request) => {
      sent.push(request["op"]);
      if (request["op"] !== "mesh-status") return { subjects: [{ hostId: "h2", name: "stolen" }] };
      const members = [
        { hostId: "h2", name: "stolen", line: "connected" },
        { hostId: "h3", name: "h2", line: "connected" },
      ];
      return { meshId: "m", self: "h1", members };
    },
    () => "/nowhere",
  );

  expect((await mesh.member("h2")).name).toBe("stolen");
  expect((await mesh.previewRevoke("h2")).expect).toEqual(["h2"]);
});
