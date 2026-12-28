import { HcConnection } from "@doriface/client";
import { type JsonValue, MESH_STATUS_DOC, PAIRED_DEVICES_DOC, type PairedDevicesDoc } from "@doriface/protocol";
import { expect, test } from "bun:test";
import { meshFixture } from "../testing/mesh-fixture.ts";
import { createHcSession } from "../testing/hc-session.ts";
import { spawnHcLink } from "./hc-machines.ts";
import { publishMeshStatusOnCore } from "./status-publisher.ts";
import { meshStatus } from "./status.ts";

const NOW = new Date("2026-11-03T12:00:00.000Z");
const status = meshStatus(meshFixture(NOW).sources, NOW);

/** A cadence no test waits on: each test asks for its ticks and the timer never fires under it. */
const NEVER = 3_600_000;

async function withCore<T>(session: ReturnType<typeof createHcSession>, use: (core: HcConnection) => Promise<T>) {
  const link = spawnHcLink({ hc: session.hc, session: session.name, env: session.env });
  const core = await HcConnection.open(link);
  try {
    return await use(core);
  } finally {
    core.close();
    link.close();
  }
}

const docOf = (session: ReturnType<typeof createHcSession>): Promise<{ value: JsonValue; version: number }> =>
  withCore(session, async (core) => core.call("doc.get", { name: MESH_STATUS_DOC }));

test("ticks reuse one persistent child across publishes, and stop closes and exits it", async () => {
  const session = createHcSession("dh-mesh-publish");
  const target = { hc: session.hc, session: session.name, env: session.env };
  let spawns = 0;
  let exited = false;
  const publisher = publishMeshStatusOnCore(
    target,
    () => status,
    status.self,
    () => {},
    (core) => {
      spawns += 1;
      const link = spawnHcLink(core);
      link.onClose(() => (exited = true));
      return link;
    },
    NEVER,
  );
  try {
    await publisher.settled();
    expect(await docOf(session)).toMatchObject({ value: status, version: 1 });
    expect(spawns).toBe(1);
    expect(exited).toBe(false);
    await publisher.tick();
    await publisher.tick();
    expect(spawns).toBe(1);
    expect(exited).toBe(false);
  } finally {
    await publisher.stop();
    await session.dispose();
  }
  expect(exited).toBe(true);
}, 30_000);

test("reopens a fresh child on the next tick when the previous link closes", async () => {
  const session = createHcSession("dh-mesh-publish-reconnect");
  const target = { hc: session.hc, session: session.name, env: session.env };
  const links: ReturnType<typeof spawnHcLink>[] = [];
  let generation = 41;
  const publisher = publishMeshStatusOnCore(
    target,
    () => ({ ...status, generation }),
    status.self,
    () => {},
    (core) => {
      const link = spawnHcLink(core);
      links.push(link);
      return link;
    },
    NEVER,
  );
  try {
    await publisher.settled();
    expect(links).toHaveLength(1);
    links[0]?.close();
    generation = 42;
    await publisher.tick();
    expect(links).toHaveLength(2);
    expect(await docOf(session)).toMatchObject({ value: { generation: 42 }, version: 2 });
  } finally {
    await publisher.stop();
    await session.dispose();
  }
});

test("a status that did not change writes nothing; one that did is written on the next tick", async () => {
  const session = createHcSession("dh-mesh-publish-twice");
  let generation = 41;
  const publisher = publishMeshStatusOnCore(
    { hc: session.hc, session: session.name, env: session.env },
    () => ({ ...status, generation }),
    status.self,
    () => {},
    spawnHcLink,
    NEVER,
  );
  try {
    await publisher.tick();
    expect(await docOf(session)).toMatchObject({ version: 1 });
    await publisher.tick();
    expect(await docOf(session)).toMatchObject({ version: 1 });
    generation = 42;
    await publisher.tick();
    const after = await docOf(session);
    expect(after.version).toBe(2);
    expect(after.value).toMatchObject({ generation: 42 });
  } finally {
    await publisher.stop();
    await session.dispose();
  }
}, 30_000);

test("each tick reads herdr's lines again before it publishes, so the document carries what the refresh found (#1239)", async () => {
  const session = createHcSession("dh-mesh-publish-refresh");
  let refreshes = 0;
  const publisher = publishMeshStatusOnCore(
    { hc: session.hc, session: session.name, env: session.env },
    () => ({ ...status, generation: refreshes }),
    status.self,
    () => {},
    spawnHcLink,
    NEVER,
    () => {
      refreshes += 1;
      return Promise.resolve();
    },
  );
  try {
    await publisher.settled();
    expect(await docOf(session)).toMatchObject({ value: { generation: 1 }, version: 1 });
    await publisher.tick();
    expect(await docOf(session)).toMatchObject({ value: { generation: 2 }, version: 2 });
  } finally {
    await publisher.stop();
    await session.dispose();
  }
}, 30_000);

test("ticks asked for while one waits are that one: a burst of mesh.json writes costs one publish (#3271)", async () => {
  const session = createHcSession("dh-mesh-publish-burst");
  let refreshes = 0;
  const publisher = publishMeshStatusOnCore(
    { hc: session.hc, session: session.name, env: session.env },
    () => ({ ...status, generation: refreshes }),
    status.self,
    () => {},
    spawnHcLink,
    NEVER,
    () => {
      refreshes += 1;
      return Promise.resolve();
    },
  );
  try {
    await Promise.all([publisher.tick(), publisher.tick(), publisher.tick(), publisher.tick()]);
    expect(refreshes).toBe(1);
    await publisher.tick();
    expect(refreshes).toBe(2);
    expect(await docOf(session)).toMatchObject({ value: { generation: 2 }, version: 2 });
  } finally {
    await publisher.stop();
    await session.dispose();
  }
});

test("a status document rewritten without its notices is restored from the host's own record", async () => {
  const session = createHcSession("dh-mesh-publish-notice");
  const publisher = publishMeshStatusOnCore(
    { hc: session.hc, session: session.name, env: session.env },
    () => status,
    status.self,
    () => {},
    spawnHcLink,
    NEVER,
  );
  try {
    await publisher.settled();
    const first = await docOf(session);
    expect(first.value).toMatchObject({ notices: [expect.objectContaining({ id: "notice-tablet" })] });
    await withCore(session, async (core) => {
      const feed = await core.subscribe();
      const restored = Promise.withResolvers<{ readonly value: JsonValue; readonly version: number }>();
      feed.onEvent((event) => {
        if (event.type !== "doc" || event.machine !== undefined || event.data.name !== MESH_STATUS_DOC) return;
        if (event.data.version <= first.version + 1) return;
        void core.call("doc.get", { name: MESH_STATUS_DOC }).then(
          (doc) => restored.resolve(doc),
          () => undefined,
        );
      });
      await core.call("doc.set", {
        name: MESH_STATUS_DOC,
        value: { ...status, notices: [] },
        version: first.version,
      });
      expect((await restored.promise).value).toMatchObject({
        notices: [expect.objectContaining({ id: "notice-tablet" })],
      });
      feed.close();
    });
  } finally {
    await publisher.stop();
    await session.dispose();
  }
});

const none = () => undefined;

test("a list of paired devices rewritten without its pairings is restored from the host's own", async () => {
  const session = createHcSession("dh-mesh-publish-devices");
  const pairing = {
    id: "p1",
    kind: "agent",
    name: "claude",
    fingerprint: "3FA9",
    pairedAt: "2026-11-03",
    unasked: true,
  };
  const own = { v: 1, self: status.self, devices: [], recent: [pairing] } as unknown as PairedDevicesDoc;
  const publisher = publishMeshStatusOnCore(
    { hc: session.hc, session: session.name, env: session.env },
    none,
    status.self,
    () => {},
    spawnHcLink,
    NEVER,
    undefined,
    none,
    none,
    () => own,
  );
  try {
    await publisher.settled();
    await withCore(session, async (core) => {
      const feed = await core.subscribe();
      const { version } = await core.call("doc.get", { name: PAIRED_DEVICES_DOC });
      const restored = Promise.withResolvers<void>();
      feed.onEvent((event) => {
        if (event.type === "doc" && event.data.name === PAIRED_DEVICES_DOC && event.data.version > version + 1)
          restored.resolve();
      });
      const emptied = { ...own, recent: [] } as unknown as JsonValue;
      await core.call("doc.set", { name: PAIRED_DEVICES_DOC, value: emptied, version });
      await restored.promise;
      expect((await core.call("doc.get", { name: PAIRED_DEVICES_DOC })).value).toMatchObject({ recent: [pairing] });
      feed.close();
    });
  } finally {
    await publisher.stop();
    await session.dispose();
  }
});

test("a host in no mesh clears the document the mesh it left had written", async () => {
  const session = createHcSession("dh-mesh-publish-clear");
  await withCore(session, (core) => core.call("doc.set", { name: MESH_STATUS_DOC, value: status, version: 0 }));
  const publisher = publishMeshStatusOnCore(
    { hc: session.hc, session: session.name, env: session.env },
    () => undefined,
    status.self,
    () => {},
    spawnHcLink,
    NEVER,
  );
  try {
    await publisher.tick();
    expect(await docOf(session)).toMatchObject({ value: null });
  } finally {
    await publisher.stop();
    await session.dispose();
  }
}, 30_000);

test("a document another host wrote is never cleared, so a seeded fixture survives", async () => {
  const session = createHcSession("dh-mesh-publish-foreign");
  await withCore(session, (core) => core.call("doc.set", { name: MESH_STATUS_DOC, value: status, version: 0 }));
  const publisher = publishMeshStatusOnCore(
    { hc: session.hc, session: session.name, env: session.env },
    () => undefined,
    "a-host-that-is-not-in-this-mesh",
    () => {},
    spawnHcLink,
    NEVER,
  );
  try {
    await publisher.tick();
    await publisher.tick();
    expect(await docOf(session)).toMatchObject({ value: status, version: 1 });
  } finally {
    await publisher.stop();
    await session.dispose();
  }
}, 30_000);

test("a core that cannot be reached is logged once, not on every tick", async () => {
  const logs: string[] = [];
  const publisher = publishMeshStatusOnCore(
    { hc: "/nonexistent/hc-for-this-test", env: {} },
    () => status,
    status.self,
    (line) => logs.push(line),
    spawnHcLink,
    NEVER,
  );
  try {
    await publisher.tick();
    await publisher.tick();
    expect(logs.length).toBe(1);
    expect(logs[0]).toContain("cannot write this host's mesh status on its core");
    expect(publisher.kill()).toEqual([]);
  } finally {
    await publisher.stop();
  }
}, 30_000);

test("stop aborts an unanswered hello promptly instead of waiting out the handshake deadline", async () => {
  const helloArrived = Promise.withResolvers<void>();
  const closes = new Set<(error: Error | undefined) => void>();
  let closed = false;
  const logs: string[] = [];
  const publisher = publishMeshStatusOnCore(
    { hc: "hc", handshakeTimeoutMs: 5_000 },
    () => status,
    status.self,
    (line) => logs.push(line),
    () => ({
      send: () => helloArrived.resolve(),
      onData: () => () => undefined,
      onClose: (listener) => {
        closes.add(listener);
        return () => closes.delete(listener);
      },
      close: () => {
        if (closed) return;
        closed = true;
        for (const listener of closes) listener(undefined);
      },
    }),
    NEVER,
  );
  await helloArrived.promise;
  const t0 = performance.now();
  await publisher.stop();
  expect(performance.now() - t0).toBeLessThan(500);
  expect(closed).toBe(true);
  expect(logs).toEqual([]);
});
