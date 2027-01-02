import { expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hashOf } from "@doriface/mesh";
import { CONFIRMED_FILE, Confirmed } from "./confirmed.ts";
import type { PeerFile } from "./peer-file.ts";
import { FakeClock, seededRandom } from "./testing/fake-clock.ts";
import { type NetHost, MeshNet } from "./testing/mesh-net.ts";
import { meshOf, peer } from "./testing/mesh-peers.ts";

// What each member holds outlives a restart (#5404), in a mesh too large for a round to ask everybody.
const NAMES = ["a", "b", "c", "d", "e", "f", "g", "h", "i"] as const;

const fileIn = (logs: string[] = []): PeerFile => ({
  path: join(mkdtempSync(join(tmpdir(), "dh-confirmed-")), CONFIRMED_FILE),
  log: (line) => void logs.push(line),
});

/** Nine members that hold the same records and have all heard so from each other. */
async function mesh() {
  const clock = new FakeClock();
  const net = new MeshNet(clock, seededRandom(5404));
  const { records } = meshOf(NAMES.map(peer));
  const files = new Map(NAMES.map((name) => [name as string, fileIn()]));
  for (const name of NAMES) net.add(peer(name), records, { confirmed: files.get(name) });
  net.host("a").write("name", { signPub: peer("a").signPub, name: "a" });
  for (const name of NAMES) net.host(name).gossip.uplinkReturned(Number.POSITIVE_INFINITY);
  await clock.advance(30 * 60_000);
  expect(net.converged()).toBe(true);
  /** Starts `name` again with `held`, and lets every other member show that it is there. */
  const restart = async (name: string, held = net.host(name).records(), file = files.get(name)): Promise<NetHost> => {
    net.host(name).gossip.stop();
    const again = net.add(peer(name), held, { confirmed: file });
    again.gossip.uplinkReturned(Number.POSITIVE_INFINITY);
    for (const other of NAMES) if (other !== name) again.policy.presence(peer(other).signPub);
    await clock.advance(60_000);
    return again;
  };
  return { clock, net, files, restart };
}

test("a host that starts again asks one member, not every one it knows to hold its records", async () => {
  const { restart } = await mesh();
  expect((await restart("b")).dials).toHaveLength(1);
  expect(new Set((await restart("b", undefined, fileIn())).dials).size).toBe(8);
});

test("what a host signed while nobody was there is still owed to everybody after it starts again", async () => {
  const { net, restart } = await mesh();
  net.partition(
    ["b"],
    NAMES.filter((name) => name !== "b"),
  );
  net.host("b").write("name", { signPub: peer("b").signPub, name: "renamed" });
  net.heal();
  await restart("b");
  expect(net.converged()).toBe(true);
});

test("a member restored to an older state and a host that remembers it otherwise hold the same after they start again", async () => {
  const { net, clock, restart } = await mesh();
  const older = net.host("c").records();
  net.host("a").write("name", { signPub: peer("a").signPub, name: "later" });
  await clock.advance(30 * 60_000);
  expect(net.converged()).toBe(true);
  await restart("b");
  await restart("c", older);
  expect(net.converged()).toBe(true);
});

test("a file that cannot be read is reported, and everything is owed as without one", async () => {
  const { restart } = await mesh();
  const logs: string[] = [];
  const file = fileIn(logs);
  writeFileSync(file.path, "not json");
  expect(new Set((await restart("b", undefined, file)).dials).size).toBe(8);
  expect(logs[0]).toStartWith("mesh: what the members hold not read, asked again:");
});

test("a hello that names one head twice still replaces what was remembered", () => {
  const { records } = meshOf(["a", "b", "c"].map(peer));
  const [oldest, newest] = [records[0], records.at(-1)].map((record) => (record === undefined ? "" : hashOf(record)));
  const confirmed = new Confirmed(() => records, fileIn());
  confirmed.heard("c", [oldest ?? "", newest ?? ""]);
  confirmed.heard("c", [oldest ?? "", oldest ?? ""]);
  expect(confirmed.held("c")).toEqual([oldest ?? ""]);
});

test("a damaged entry is reported, and the good ones beside it are kept", () => {
  const { records } = meshOf(["a", "b", "c"].map(peer));
  const head = records.slice(-1).map(hashOf).join();
  const logs: string[] = [];
  const file = fileIn(logs);
  writeFileSync(file.path, JSON.stringify({ v: 1, held: { b: [head], c: "damaged" } }));
  const confirmed = new Confirmed(() => records, file);
  expect(confirmed.held("b")).toEqual([head]);
  expect(confirmed.owedCount("c")).toBe(records.length);
  expect(logs).toEqual(["mesh: what the members hold: 1 of 2 entries not read, asked again"]);
});

test("a hello replaces what the file says of its peer, also when it names less", () => {
  const { records } = meshOf(["a", "b", "c"].map(peer));
  const file = fileIn();
  const [oldest, newest] = [records[0], records.at(-1)].map((record) => (record === undefined ? "" : hashOf(record)));
  new Confirmed(() => records, file).heard("c", [newest ?? ""]);
  const again = new Confirmed(() => records, file);
  expect(again.owedCount("c")).toBe(0);
  again.heard("c", [oldest ?? ""]);
  expect(again.owedCount("c")).toBe(records.length - 1);
  expect(new Confirmed(() => records, file).owedCount("c")).toBe(records.length - 1);
});
