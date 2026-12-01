import { describe, expect, test } from "bun:test";
import { base64urlEncode } from "@doriface/crypto";
import { INDEX_RULES } from "../mesh/authorize-index.ts";
import { meshFileJson, newMeshFile, parseMeshFile, RESTORE_FORMAT } from "./mesh-file.ts";

const record = { body: "body", sig: "sig" };

/** A version-3 mesh file holding `saved` as its persisted index. */
const fileWithIndex = (saved: object) =>
  parseMeshFile({ version: 3, meshId: "m", generation: 1, self: { n: 1 }, records: [record], index: saved });

describe("the mesh file format guard", () => {
  test("a fresh file is written in the format a v2 reader accepts", () => {
    expect(meshFileJson(newMeshFile("mesh-1", [record], 1)).version).toBe(2);
  });

  test("this build reads legacy, client admission, and readmission formats", () => {
    for (const version of [2, 3, 4]) {
      const file = parseMeshFile({ version, meshId: "m", generation: 1, self: { n: 1 }, records: [record] });
      expect(file.version).toBe(version);
    }
  });

  test("a format above what this build reads is refused before anything else runs", () => {
    expect(() => parseMeshFile({ version: 5, meshId: "m", generation: 1, self: { n: 1 }, records: [record] })).toThrow(
      "mesh.json: unsupported format",
    );
  });

  test("a format below what this build reads is refused too", () => {
    expect(() => parseMeshFile({ version: 1, meshId: "m", generation: 1, self: { n: 1 }, records: [record] })).toThrow(
      "mesh.json: unsupported format",
    );
  });

  test("a readmit still waiting for its past in dangling is written in the format that reads it", () => {
    const key = (fill: number) => base64urlEncode(new Uint8Array(32).fill(fill));
    const sig = base64urlEncode(new Uint8Array(64).fill(9));
    const readmit = {
      body: JSON.stringify({
        v: 3,
        mesh: "a".repeat(26),
        type: "readmit",
        by: key(1),
        n: 2,
        prev: [key(2)],
        subject: {
          old: key(3),
          signPub: key(4),
          noise: key(5),
          name: "phone",
          nonce: base64urlEncode(new Uint8Array(16).fill(6)),
          at: 1,
          newSig: sig,
          oldSig: sig,
        },
      }),
      sig,
    };
    for (const version of [2, 3]) {
      const parsed = parseMeshFile({
        version,
        meshId: "m",
        generation: 1,
        self: { n: 1 },
        records: [record],
        dangling: [readmit],
      });
      expect(meshFileJson(parsed).version).toBe(RESTORE_FORMAT);
    }
  });

  test("a parsed file keeps its version, so a rewrite never silently downgrades it", () => {
    for (const version of [3, 4]) {
      const parsed = parseMeshFile({ version, meshId: "m", generation: 7, self: { n: 3 }, records: [record] });
      expect(meshFileJson(parsed).version).toBe(version);
    }
  });

  test("a member's kind survives a persisted index, and an index that predates kinds reads as a machine", () => {
    const client = { signPub: "s", hostId: "h", noisePub: "n", name: "phone", hcId: "c", kind: "client" };
    const withoutBinding = parseMeshFile({
      version: 3,
      meshId: "m",
      generation: 1,
      self: { n: 1 },
      records: [record],
      index: { generation: 1, rules: INDEX_RULES, members: [client], revoked: [], superseded: [], named: [] },
    });
    expect(withoutBinding.index).toBeUndefined();
    const withKind = parseMeshFile({
      ...meshFileJson(withoutBinding),
      index: {
        generation: 1,
        rules: INDEX_RULES,
        members: [{ ...client, admitter: "inviter", admitId: "governing-admit" }],
        revoked: [],
        superseded: [],
        named: [],
      },
    });
    expect(withKind.index?.members[0]?.kind).toBe("client");
    expect(withKind.index?.members[0]?.admitter).toBe("inviter");
    expect(withKind.index?.members[0]?.admitId).toBe("governing-admit");
    const legacy = { signPub: "s", hostId: "h", noisePub: "n", name: "box", hcId: "c" };
    const older = parseMeshFile({
      version: 2,
      meshId: "m",
      generation: 1,
      self: { n: 1 },
      records: [record],
      index: { generation: 1, rules: INDEX_RULES, members: [legacy], revoked: [], superseded: [], named: [] },
    });
    expect(older.index?.members[0]?.kind).toBe("machine");
  });

  test("an index saved under other admission rules, or none, reads as missing so the host rebuilds it (#1483)", () => {
    const index = { generation: 1, members: [], revoked: [], superseded: [], named: [] };
    expect(fileWithIndex(index).index).toBeUndefined();
    expect(fileWithIndex({ ...index, rules: INDEX_RULES - 1 }).index).toBeUndefined();
    expect(fileWithIndex({ ...index, rules: INDEX_RULES }).index?.rules).toBe(INDEX_RULES);
  });
});
