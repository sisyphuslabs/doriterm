import { expect, test } from "bun:test";
import type { HcConnection } from "@doriface/client";
import type { OpenConnection } from "./open-connection.ts";
import { MeshConnections } from "./mesh-connections.ts";
import { type ConnectionSettings, DEFAULT_SETTINGS, type MemberTarget } from "./settings.ts";
import { silentFrames } from "./silent-frames.test-support.ts";

// store.ts builds the app's store from localStorage as it loads; bun has none, so an empty one stands in for that load.
Object.assign(globalThis, { localStorage: { getItem: () => null, setItem: () => undefined } });
const { ConnectionStore } = await import("./store.ts");
Reflect.deleteProperty(globalThis, "localStorage");

const paired: MemberTarget = { hostId: "a", hostName: "studio", hostKey: "key-a", directUrl: "" };
const viewB: MemberTarget = { hostId: "b", hostName: "b", hostKey: "key-b", directUrl: "", meshId: "m" };

/** The relay a pairing link named, which a release build replaces with the production relay as it dials. */
const SAVED: ConnectionSettings = {
  ...DEFAULT_SETTINGS,
  mode: "relay",
  relayUrl: "ws://127.0.0.1:9",
  hostId: paired.hostId,
  hostName: paired.hostName,
  hostKey: paired.hostKey,
  members: [paired],
};

function session(coreName: string, closed: () => void): HcConnection {
  return {
    ...silentFrames,
    hello: { core: { name: coreName } },
    onClose: () => () => undefined,
    close: closed,
  } as unknown as HcConnection;
}

const bump = (counts: Map<string, number>, hostId: string): void =>
  void counts.set(hostId, (counts.get(hostId) ?? 0) + 1);

function meshOf(): { mesh: MeshConnections; dials: Map<string, number>; closes: Map<string, number> } {
  const dials = new Map<string, number>();
  const closes = new Map<string, number>();
  const mesh = new MeshConnections(SAVED, (settings, save) => {
    const open = (): Promise<OpenConnection> => {
      bump(dials, settings.hostId);
      const name = settings.hostId === "b" ? "build-box" : "studio";
      return Promise.resolve({ connection: session(name, () => bump(closes, settings.hostId)), path: "relay" });
    };
    return new ConnectionStore(settings, open, save);
  });
  return { mesh, dials, closes };
}

function allOpen(mesh: MeshConnections, count: number): Promise<void> {
  return new Promise((resolve) => {
    const read = (): void => {
      const entries = mesh.entries();
      if (entries.length !== count || entries.some((entry) => entry.state.phase !== "open")) return;
      off();
      resolve();
    };
    const off = mesh.subscribe(read);
    read();
  });
}

test("a mesh republishing its members leaves the paired host's open session alone, whatever relay was saved", async () => {
  const { mesh, dials, closes } = meshOf();
  try {
    mesh.start();
    mesh.setViewMembers([viewB]);
    await allOpen(mesh, 2);
    for (let i = 0; i < 3; i++) mesh.setViewMembers([{ ...viewB }]);
    expect(dials.get("a")).toBe(1);
    expect(closes.get("a") ?? 0).toBe(0);
    expect(mesh.entries().find((entry) => entry.target.hostId === "a")?.state.phase).toBe("open");
  } finally {
    mesh.stop();
  }
});

test("a session paired over another relay than this build dials is closed, and the machine is dialled once on its own relay", async () => {
  const { mesh, dials, closes } = meshOf();
  try {
    const pairing = session("studio", () => bump(closes, "pairing"));
    mesh.pair(SAVED, { connection: pairing, path: "relay" });
    await allOpen(mesh, 1);
    expect(closes.get("pairing")).toBe(1);
    expect(dials.get("a")).toBe(1);
    expect(mesh.selected?.settings.relayUrl).not.toBe(SAVED.relayUrl);
  } finally {
    mesh.stop();
  }
});

test("a learned member whose core answers with another name than its mesh name is not dialled again on a republish", async () => {
  const { mesh, dials, closes } = meshOf();
  try {
    mesh.start();
    mesh.setViewMembers([viewB]);
    await allOpen(mesh, 2);
    for (let i = 0; i < 3; i++) mesh.setViewMembers([{ ...viewB }]);
    expect(dials.get("b")).toBe(1);
    expect(closes.get("b") ?? 0).toBe(0);
  } finally {
    mesh.stop();
  }
});
