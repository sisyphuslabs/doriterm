import { afterEach, expect, test } from "bun:test";
import { base64urlEncode, generateEd25519 } from "@doriface/crypto";
import { memoryLinkPair } from "@doriface/crypto/testing";
import { MAX_RECORDS } from "@doriface/mesh";
import { JOINER_EXPECTS, type MeshLine, MeshLines, parseLine, recordLines, ROSTER_EXPECTS } from "@doriface/mesh/join";
import { chmodSync, existsSync, readFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { serveRoster } from "../mesh/roster.ts";
import { KnownHosts, loadDeviceKey } from "../state/known-hosts.ts";
import { PrivateStateRefused } from "../state/private-state-refused.ts";
import { failure, removeSides, side } from "../testing/join-harness.ts";
import { setup } from "../testing/roster-harness.ts";
import { joinMcp, mcpMachines } from "./mcp-roster.ts";

afterEach(removeSides);

const foreign = () => base64urlEncode(generateEd25519().publicKey);
type Rewrite = (line: MeshLine) => readonly MeshLine[];

// Keep both halves of enrollment real. Only the transport between them can alter a host frame.
function paired(dir = side("mcp").dir) {
  const { a, devices, deps } = setup();
  const { hostId, noise } = a.m.identity;
  const device = loadDeviceKey(dir);
  devices.add(device.publicKey, "assistant");
  new KnownHosts(dir).add({ hostId, hostKey: noise.publicKey, relayUrl: "https://relay.example" });
  const path = join(dir, "mcp-roster.json");
  const saved = () => readFileSync(path, "utf8");
  const session = (rewrite: Rewrite = (line) => [line]) => {
    const [host, client] = memoryLinkPair(true);
    host.tap = (bytes) => {
      const line = parseLine(new TextDecoder().decode(bytes).trim());
      if (!line || line === "unknown") throw new Error("invalid host frame");
      return rewrite(line).map((item) => new TextEncoder().encode(JSON.stringify(item) + "\n"));
    };
    const open = async () => {
      const lines = new MeshLines(client, JOINER_EXPECTS);
      void failure(serveRoster(new MeshLines(host, ROSTER_EXPECTS), device.publicKey, deps));
      return lines;
    };
    return { open, sent: client.sent, enroll: () => joinMcp(dir, hostId, open) };
  };
  return { dir, hostId, path, saved, session };
}

test("a foreign inviter is refused before signing a card for the paired host", async () => {
  const peer = paired();
  const run = peer.session((line) => [line.t === "offer" ? { ...line, inviter: foreign() } : line]);
  await expect(run.enroll()).rejects.toThrow("unexpected MCP roster offer");
  expect(run.sent).toHaveLength(0);
  expect(existsSync(peer.path)).toBe(false);
});

test("a refresh offer cannot change the enrolled mesh even from the same host", async () => {
  const peer = paired();
  await peer.session().enroll();
  const before = peer.saved();
  const run = peer.session((line) => [line.t === "offer" ? { ...line, mesh: foreign() } : line]);
  await expect(run.enroll()).rejects.toThrow("unexpected MCP roster offer");
  expect(run.sent).toHaveLength(0);
  expect(peer.saved()).toBe(before);
});

test("a concurrent second mesh cannot overwrite the first enrollment under the state lock", async () => {
  const first = paired();
  const second = paired(first.dir);
  let before = "";
  // Both joins read an empty roster. Complete the first while the other is still dialing.
  const other = joinMcp(second.dir, second.hostId, async () => {
    await first.session().enroll();
    before = first.saved();
    return second.session().open();
  });
  await expect(other).rejects.toThrow("another MCP mesh is already enrolled");
  expect(first.saved()).toBe(before);
  await expect(second.session().enroll()).rejects.toThrow("outside the enrolled mesh");
  expect((await first.session().enroll()).map((m) => m.hostId)).toEqual([first.hostId]);
});

test.skipIf(process.platform === "win32")("a shared signing key is refused before refreshing", async () => {
  const peer = paired();
  await peer.session().enroll();
  const before = peer.saved();
  chmodSync(join(peer.dir, "mcp-sign.json"), 0o644);
  const run = peer.session();
  await expect(run.enroll()).rejects.toThrow(PrivateStateRefused);
  expect(run.sent).toHaveLength(0);
  expect(peer.saved()).toBe(before);
});

test("a foreign done before the records is ignored until this mesh finishes", async () => {
  const peer = paired();
  const run = peer.session((line) => (line.t === "records" ? [{ t: "done", mesh: foreign() }, line] : [line]));
  expect((await run.enroll()).map((m) => m.hostId)).toEqual([peer.hostId]);
});

test("a foreign done alone cannot commit a complete signed roster", async () => {
  const peer = paired();
  const run = peer.session((line) => [line.t === "done" ? { ...line, mesh: foreign() } : line]);
  await expect(run.enroll()).rejects.toThrow();
  expect(existsSync(peer.path)).toBe(false);
});

test("the roster record limit counts signed duplicates across frames before merging", async () => {
  const peer = paired();
  // No done: the cap must be enforced as frames arrive, before signature checks or commit.
  const batch = (size: number) =>
    peer.session((line) => {
      if (line.t === "done") return [];
      if (line.t !== "records") return [line];
      const [found] = line.records;
      if (!found) throw new Error("missing founder");
      return recordLines([...line.records, ...Array.from({ length: size - line.records.length }, () => found)]);
    });
  await expect(batch(MAX_RECORDS).enroll()).rejects.toThrow("the roster is current");
  await expect(batch(MAX_RECORDS + 1).enroll()).rejects.toThrow("MCP roster exceeds record limit");
  expect(existsSync(peer.path)).toBe(false);
});

test("a saved roster refresh cannot switch a running client to another valid mesh", async () => {
  const first = paired();
  await first.session().enroll();
  const reader = mcpMachines(first.dir);
  if (!reader) throw new Error("missing initial roster");

  // Simulate a fresh enrollment on disk with the same device and signing keys.
  unlinkSync(first.path);
  const other = paired(first.dir);
  await other.session().enroll();
  expect(mcpMachines(first.dir)?.machines.map((m) => m.hostId)).toEqual([other.hostId]);
  const updates: string[] = [];
  const refresh = () => reader.refresh((machines) => updates.push(...machines.map((m) => m.hostId)));
  expect(refresh).toThrow("MCP membership was cleared or replaced");
  expect(refresh).toThrow("MCP membership was cleared or replaced");
  expect(updates).toEqual([]);
  expect(reader.machines.map((m) => m.hostId)).toEqual([first.hostId]);
});
