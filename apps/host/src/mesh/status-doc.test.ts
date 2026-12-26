import { HcRpcError, isJsonObject, type JsonValue, MESH_STATUS_DOC } from "@doriface/protocol";
import { describe, expect, test } from "bun:test";
import { meshFixture } from "../testing/mesh-fixture.ts";
import { type DocStore, publishMeshStatus } from "./status-doc.ts";
import { meshStatus } from "./status.ts";

const NOW = new Date("2026-11-03T12:00:00.000Z");
const status = meshStatus(meshFixture(NOW).sources, NOW);

/** herdr's document semantics: a set must name the current version, and every write bumps it. */
class Docs implements DocStore {
  value: JsonValue = null;
  version = 0;
  sets = 0;
  /** Writes another client makes right after each of our reads, before our set lands. */
  racing: JsonValue[] = [];
  /** When set, the next set waits for it; `held` resolves once that set has been called. */
  hold: Promise<void> | undefined;
  readonly held = Promise.withResolvers<void>();

  async get(name: string) {
    expect(name).toBe(MESH_STATUS_DOC);
    const reply = { value: this.value, version: this.version };
    const other = this.racing.shift();
    if (other !== undefined) {
      this.value = other;
      this.version += 1;
    }
    return reply;
  }

  async set(name: string, value: JsonValue, version: number) {
    expect(name).toBe(MESH_STATUS_DOC);
    this.sets += 1;
    const hold = this.hold;
    this.hold = undefined;
    if (hold !== undefined) {
      this.held.resolve();
      await hold;
    }
    if (version !== this.version)
      throw new HcRpcError({ code: -32000, message: "conflict", data: { kind: "conflict" } });
    this.value = value;
    this.version += 1;
    return { version: this.version };
  }
}

describe("publishing the status document", () => {
  test("writes the status at the current version", async () => {
    const docs = new Docs();
    expect(await publishMeshStatus(docs, () => status, status.self)).toBe("written");
    expect(docs.value).toEqual(status);
    expect(docs.version).toBe(1);
  });

  test("leaves a document that already holds the status alone, whatever its key order", async () => {
    const docs = new Docs();
    docs.value = Object.fromEntries(Object.entries(status).toReversed());
    expect(await publishMeshStatus(docs, () => status, status.self)).toBe("unchanged");
    expect(docs.sets).toBe(0);
  });

  test("a client that wrote between our read and our write: read again and write at the new version", async () => {
    const docs = new Docs();
    docs.racing = [{ approve: "someone else" }];
    expect(await publishMeshStatus(docs, () => status, status.self)).toBe("written");
    expect(docs.value).toEqual(status);
    expect(docs.sets).toBe(2);
  });

  test("two publishes on one host: the newer status survives the older one's set landing late", async () => {
    const docs = new Docs();
    const gate = Promise.withResolvers<void>();
    docs.hold = gate.promise;
    let generation = 41;
    const current = () => ({ ...status, generation });
    const older = publishMeshStatus(docs, current, status.self);
    await docs.held.promise;
    generation = 42;
    expect(await publishMeshStatus(docs, current, status.self)).toBe("written");
    gate.resolve();
    expect(await older).toBe("unchanged");
    expect(isJsonObject(docs.value) ? docs.value["generation"] : undefined).toBe(42);
  });

  test("a host that left its mesh writes the document empty, so no client reads the mesh it left", async () => {
    const docs = new Docs();
    docs.value = status;
    docs.version = 3;
    expect(await publishMeshStatus(docs, () => undefined, status.self)).toBe("cleared");
    expect(docs.value).toBeNull();
  });

  test("a status document rewritten without its notices is restored from the host's own record", async () => {
    const docs = new Docs();
    docs.value = { ...status, notices: [] };
    docs.version = 4;
    expect(await publishMeshStatus(docs, () => status, status.self)).toBe("written");
    expect(docs.value).toEqual(status);
    expect(status.notices).toHaveLength(1);
  });

  test("a host that left its mesh clears its own document in a shape the parser no longer reads (#809)", async () => {
    const stale: JsonValue[] = [
      { self: status.self, members: "an older shape" },
      { ...status, v: status.v + 1 },
      { ...status, members: [] },
    ];
    const runs = stale.map(async (value) => {
      const docs = new Docs();
      docs.value = value;
      return { done: await publishMeshStatus(docs, () => undefined, status.self), left: docs.value };
    });
    expect(await Promise.all(runs)).toEqual(stale.map(() => ({ done: "cleared", left: null })));
  });

  test("a document of another shape that names another host, or names none, is left alone", async () => {
    const others: JsonValue[] = [{ self: "a-different-host", members: 1 }, { members: [] }, [status.self], status.self];
    const runs = others.map(async (value) => {
      const docs = new Docs();
      docs.value = value;
      return { done: await publishMeshStatus(docs, () => undefined, status.self), sets: docs.sets };
    });
    expect(await Promise.all(runs)).toEqual(others.map(() => ({ done: "unchanged", sets: 0 })));
  });

  test("an empty document stays empty on a host that is in no mesh", async () => {
    const docs = new Docs();
    expect(await publishMeshStatus(docs, () => undefined, status.self)).toBe("unchanged");
    expect(docs.sets).toBe(0);
  });

  test("a document that names another host is left alone, so no host clears one it did not write", async () => {
    const docs = new Docs();
    docs.value = status;
    expect(await publishMeshStatus(docs, () => undefined, "a-different-host")).toBe("unchanged");
    expect(docs.value).toEqual(status);
    expect(docs.sets).toBe(0);
  });

  test("gives up with the conflict after three racing writers in a row", async () => {
    const docs = new Docs();
    docs.racing = [1, 2, 3];
    const failed = await publishMeshStatus(docs, () => status, status.self).catch((error: unknown) => error);
    expect(failed).toBeInstanceOf(HcRpcError);
    expect(docs.sets).toBe(3);
    expect(docs.value).toBe(3);
  });

  test("any other refusal is not retried", async () => {
    let sets = 0;
    const refusing: DocStore = {
      get: async () => ({ value: null, version: 0 }),
      set: async () => {
        sets += 1;
        throw new HcRpcError({ code: -32000, message: "unavailable", data: { kind: "unavailable" } });
      },
    };
    await expect(publishMeshStatus(refusing, () => status, status.self)).rejects.toThrow("unavailable");
    expect(sets).toBe(1);
  });
});
