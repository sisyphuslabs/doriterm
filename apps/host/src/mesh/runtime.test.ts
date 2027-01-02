import { describe, expect, test } from "bun:test";
import { ATTACHED_DOC, cutsOffIn, type JsonValue } from "@doriface/protocol";
import { base64urlDecode, type ByteLink, type SecureLink, SecureLinkError } from "@doriface/crypto";
import { MeshRuntime, type MeshRuntimeOptions } from "./runtime.ts";
import { cutsOffInTime } from "./ssh-line.ts";
import { FakeClock, seededRandom } from "./testing/fake-clock.ts";
import type { MeshStore } from "../state/mesh.ts";
import { cardFor } from "../testing/mesh-history.ts";
import { meshOf, type Peer, peer, storeOf } from "./testing/mesh-peers.ts";
import { SETTLING } from "./line-grants.ts";
import { FakeMachines, hcError } from "./testing/fake-machines.ts";
import { meshVia } from "./via.ts";

const PROGRAM = "/opt/doriface-host";
const STATE = "/state";
const [a, b] = [peer("a"), peer("b")];
const offline = () => Promise.reject(new SecureLinkError(4404, "host is not connected to the relay (4404)"));

function runtime(
  spawnReach?: MeshRuntimeOptions["spawnReach"],
  more: Partial<MeshRuntimeOptions> = {},
): {
  clock: FakeClock;
  machines: FakeMachines;
  mesh: MeshRuntime;
  store: MeshStore;
} {
  const clock = new FakeClock();
  const machines = new FakeMachines(clock);
  const { records, meshId } = meshOf([a, b]);
  const store = storeOf(a, records);
  const mesh = new MeshRuntime({
    store,
    identity: a.machine.identity,
    meshId,
    clock,
    random: seededRandom(41),
    dial: offline,
    dialLine: offline,
    machines,
    program: PROGRAM,
    stateDir: STATE,
    log: () => undefined,
    look: { asksPerson: async () => false, accepts: async () => undefined, press: async () => undefined },
    ...(spawnReach === undefined ? {} : { spawnReach, sshConfig: () => Promise.resolve("proxycommand own %h") }),
    ...more,
  });
  return { clock, machines, mesh, store };
}

/** a admits `joiner` through its own store, as a served join does, and hands the record to sync. */
function admitAs(store: MeshStore, mesh: MeshRuntime, joiner: Peer): void {
  const card = cardFor(joiner.machine, mesh.gossip.meshId, a.machine);
  const record = store.sign(a.machine.identity, (n, prev) => ({
    v: 2,
    mesh: mesh.gossip.meshId,
    type: "admit",
    by: a.signPub,
    n,
    prev,
    subject: { card },
  }));
  mesh.gossip.stored([record]);
}

const timesOf = (calls: readonly string[], call: string): readonly number[] =>
  calls.filter((entry) => entry.endsWith(` ${call}`)).map((entry) => Number(entry.split(" ")[0]));

/** A line that takes everything and says nothing, but for what is given. */
const silentLine = (given: Partial<ByteLink>): ByteLink => ({
  send: () => undefined,
  onData: () => () => undefined,
  onClose: () => () => undefined,
  close: () => undefined,
  ...given,
});

/** b did not answer at 0, and each dial after it is noted with its time; herdr dials its line when asked to, or not. */
async function probing(line: "down" | "connected" | "none", herdr: "dials" | "dials nothing" | "is silent" = "dials") {
  const dialed: string[] = [];
  const note = (what: string, answer: () => Promise<ByteLink>) => () => {
    dialed.push(what + " " + clock.now() / 1_000);
    return answer();
  };
  const { clock, machines, mesh } = runtime(undefined, {
    dial: note("session", offline) as MeshRuntimeOptions["dial"],
    dialLine: note("line", async () => silentLine({})),
  });
  if (line !== "none") {
    const state = line === "down" ? "unreachable" : line;
    machines.seed({ name: "b", target: meshVia(PROGRAM, STATE, b.hostId), via: true, state });
  }
  const connect = machines.connect.bind(machines);
  if (line === "none")
    machines.failAdds.set(
      "b",
      Array.from({ length: 9 }, () => hcError("unreachable", "b: no answer")),
    );
  machines.connect = async (name) => {
    if (herdr === "dials") await mesh.lines.grant(b.hostId);
    return connect(name);
  };
  mesh.gossip.owedCount = () => 0;
  await mesh.start();
  mesh.policy.report(b.signPub, 4404);
  machines.stallLists = herdr === "is silent";
  await clock.advance(50_000);
  const gated = mesh.policy.gate(b.signPub)?.cause;
  mesh.stop();
  return { dialed, gated };
}

/** When b, which herdr has no line to, is added: it is away from the start and back at `backAt`, and calls nobody itself. */
async function addedAt(backAt: number): Promise<number> {
  const answer = async () => (clock.now() >= backAt ? silentLine({}) : offline());
  const { clock, machines, mesh } = runtime(undefined, {
    dial: answer as MeshRuntimeOptions["dial"],
    dialLine: answer,
  });
  const add = machines.add.bind(machines);
  let added: number | undefined;
  machines.add = async (name, via, temporary) => {
    const line = await mesh.lines.grant(b.hostId);
    if (!line.ok) throw hcError("unreachable", line.reason);
    added = clock.now();
    return add(name, via, temporary);
  };
  mesh.gossip.owedCount = () => 0;
  await mesh.start();
  await clock.until(() => added !== undefined, 2_000_000, 1_000);
  mesh.stop();
  return added ?? 0;
}

describe("the running host's mesh wiring (sections 8.1 and 8.2)", () => {
  test("presence of a member whose line is down makes herdr dial it within 0-2 s", async () => {
    const { clock, machines, mesh } = runtime();
    machines.seed({ name: "b", target: meshVia(PROGRAM, STATE, b.hostId), via: true, state: "unreachable" });
    await mesh.start();
    mesh.presence(b.signPub, "hc");
    await clock.advance(2_000);
    const connects = timesOf(machines.calls, "connect b");
    expect(connects.length).toBe(1);
    expect(connects[0]).toBeLessThanOrEqual(2_000);
  });

  test.each([
    [200_000, 210_000],
    [400_000, 450_000],
    [800_000, 930_000],
  ])(
    "a member without a line that is back after %i ms is added by the next probe, which the failed adds do not put off",
    async (backAt, probeAt) => {
      const added = await addedAt(backAt);
      expect(added).toBeGreaterThanOrEqual(backAt);
      // The first probe after 30 s, each next one twice as long after the one before; 2 s is the spread of a presence.
      expect(added).toBeLessThanOrEqual(probeAt + 2_000);
    },
  );

  test("a member this host's own probe finds back is added then, whatever its add still had to wait", async () => {
    const { clock, machines, mesh } = runtime(undefined, {
      dial: (async () => silentLine({})) as MeshRuntimeOptions["dial"],
      dialLine: async () => silentLine({}),
    });
    machines.failAdds.set("b", [hcError("unreachable", "b: no answer"), hcError("unreachable", "b: no answer")]);
    mesh.gossip.owedCount = () => 0;
    await mesh.start();
    await clock.advance(31_000);
    expect(timesOf(machines.calls, "add b")).toHaveLength(2);
    // Its second wait is 60 s long; the probe is due 30 s after this miss.
    mesh.policy.report(b.signPub, 4404);
    await clock.advance(33_000);
    expect((await machines.list()).map((machine) => machine.name)).toEqual(["b"]);
    mesh.stop();
  });

  test("a host that joined while it settles adds the other computer as soon as the settle ends (10-20 s)", async () => {
    const { clock, machines, mesh } = runtime();
    const add = machines.add.bind(machines);
    machines.add = async (name, via) => {
      const granted = await mesh.policy.acquire(b.signPub, "line");
      if (!granted.ok && granted.reason === "settling")
        machines.failAdds.set(name, [hcError("unreachable", `b: ${SETTLING} for 17 s`)]);
      return add(name, via);
    };
    mesh.policy.uplinkReturned(() => [b.signPub], 0);
    await mesh.start();
    await clock.advance(25_000);
    const adds = timesOf(machines.calls, "add b");
    expect(adds[0]).toBe(0);
    expect(adds).toHaveLength(2);
    expect(adds[1]).toBeGreaterThanOrEqual(10_000);
    expect(adds[1]).toBeLessThanOrEqual(20_000);
    expect((await machines.list()).map((machine) => machine.name)).toEqual(["b"]);
    mesh.stop();
  });

  test("a machine is not removed for a mesh line that the settle can only refuse: it is replaced once the settle ends (#4576)", async () => {
    const { clock, machines, mesh } = runtime();
    machines.seed({ name: "previous", target: "old", id: b.hcId });
    machines.failAdds.set("b", [hcError("already_added"), hcError("already_added")]);
    mesh.lines.reachedCore = () => b.hcId;
    const add = machines.add.bind(machines);
    let returned = false;
    machines.add = async (name, via) => {
      const granted = await mesh.policy.acquire(b.signPub, "line");
      if (!granted.ok && granted.reason === "settling") throw hcError("unreachable", `b: ${SETTLING} for 17 s`);
      // The uplink drops and returns while herdr still answers the first add.
      if (!returned) mesh.policy.uplinkReturned(() => [b.signPub], 0);
      returned = true;
      return add(name, via);
    };
    await mesh.start();
    await clock.advance(9_000);
    expect(machines.calls).toEqual(["0 add b"]);
    await clock.advance(16_000);
    expect(machines.calls.map((call) => call.replace(/^\S+ /, ""))).toEqual(["add b", "add b", "rm previous", "add b"]);
    mesh.stop();
  });

  describe("a due probe of a member that is owed nothing (#5404)", () => {
    test("is its line's own dial, so its return costs one dial", async () => {
      expect(await probing("down")).toEqual({ dialed: ["line 30"], gated: undefined });
    });

    test("is a sync session where herdr has no line that is down", async () => {
      expect(await probing("connected")).toEqual({ dialed: ["session 30"], gated: "offline" });
      expect(await probing("none")).toEqual({ dialed: ["session 30"], gated: "offline" });
    });

    test("is a sync session 15 s later when herdr dialed nothing", async () => {
      expect(await probing("down", "dials nothing")).toEqual({ dialed: ["session 45"], gated: "offline" });
    });
  });

  test("a probe does not wait for a line that only an old list of herdr's has", async () => {
    // herdr stops answering: after the 1.5 s a list read may take, a sync session is the probe, with no 15 s before it.
    expect(await probing("down", "is silent")).toEqual({ dialed: ["session 31.5"], gated: "offline" });
  });

  test("a stopped runtime acts on no wake-up still pending", async () => {
    const { clock, machines, mesh } = runtime();
    machines.seed({ name: "b", target: meshVia(PROGRAM, STATE, b.hostId), via: true, state: "unreachable" });
    await mesh.start();
    mesh.presence(b.signPub, "hc");
    mesh.stop();
    await clock.advance(10 * 60_000);
    expect(timesOf(machines.calls, "connect b")).toEqual([]);
  });

  test("a new admission is added after the 0-5 s jitter, not before", async () => {
    const { clock, machines, mesh, store } = runtime();
    machines.seed({ name: "b", target: meshVia(PROGRAM, STATE, b.hostId), via: true });
    await mesh.start();
    await clock.advance(1_000);
    admitAs(store, mesh, peer("c"));
    await mesh.reconciler.idle();
    expect(timesOf(machines.calls, "add c")).toEqual([]);
    await clock.advance(5_000);
    await mesh.reconciler.idle();
    const adds = timesOf(machines.calls, "add c");
    expect(adds.length).toBe(1);
    expect(adds[0]).toBeGreaterThanOrEqual(1_000);
    expect(adds[0]).toBeLessThanOrEqual(6_000);
    mesh.stop();
  });

  test("stopping MeshRuntime calls policy.stop() and cancels pending dial timers", async () => {
    const { clock, mesh } = runtime();
    await mesh.start();
    mesh.policy.report(b.signPub, "refused");
    mesh.policy.report(b.signPub, 4412);
    mesh.policy.presence(b.signPub);
    mesh.policy.added("c");
    expect(clock.pendingTimers).toBeGreaterThan(0);
    mesh.stop();
    expect(clock.pendingTimers).toBe(0);
  });

  test.each([
    ["its own core", "own", 0],
    ["another core", "ffffffffffffffffffffffffffffffff", 4401],
  ])(
    "a member's line to a machine attached here may name %s in its hello, as its line to this core",
    async (_, core, code) => {
      const reached: string[] = [];
      const closes: (number | undefined)[] = [];
      let deliver: ((bytes: Uint8Array) => void) | undefined;
      const { machines, mesh, store } = runtime(() =>
        silentLine({ send: (bytes) => void reached.push(new TextDecoder().decode(bytes)) }),
      );
      machines.seed({ name: "box1", target: "me@10.0.0.7", state: "connected" });
      const id = core === "own" ? store.authorizeIndex()?.member(b.noisePub)?.hcId : core;
      const secure = silentLine({
        onData: (listener) => ((deliver = listener), () => undefined),
        close: (given) => void closes.push(given),
      });
      mesh.serveAttached(Object.assign(secure, { remoteStatic: base64urlDecode(b.noisePub) }) as unknown as SecureLink);
      const params = { framed: true, core: { id, name: "b" } };
      const hello = JSON.stringify({ jsonrpc: "2.0", id: 0, method: "hello", params });
      deliver?.(new TextEncoder().encode('{"v":1,"name":"box1"}\n' + hello + "\n"));
      await new Promise((resolve) => setImmediate(resolve));
      expect([reached.join("").includes('"hello"'), closes]).toEqual([code === 0, code === 0 ? [] : [code]]);
      mesh.stop();
    },
  );

  test("the document says which machines' lines are cut off, by how each was last started (#5322)", async () => {
    let written: JsonValue = null;
    let config = "hostname 10.0.0.7";
    const { clock, machines, mesh } = runtime(() => silentLine({}), {
      sshConfig: () => Promise.resolve(config),
      docs: {
        get: async () => ({ value: written, version: 1 }),
        set: async (name, value) => {
          if (name === ATTACHED_DOC) written = value;
          return { version: 2 };
        },
      },
    });
    machines.seed({ name: "box1", target: "me@10.0.0.7", state: "connected" });
    const says = (): boolean => cutsOffIn(written, a.hostId, "box1");
    const lineTo = async (): Promise<void> => {
      let deliver: ((bytes: Uint8Array) => void) | undefined;
      const secure = silentLine({ onData: (listener) => ((deliver = listener), () => undefined) });
      mesh.serveAttached(Object.assign(secure, { remoteStatic: base64urlDecode(b.noisePub) }) as unknown as SecureLink);
      deliver?.(new TextEncoder().encode('{"v":1,"name":"box1"}\n'));
      await clock.advance(0);
    };
    await mesh.attached?.viewChanged(mesh.gossip.view);
    expect([written !== null, says()]).toEqual([true, false]);
    await lineTo();
    expect(says()).toBe(cutsOffInTime(process.platform));
    // The person names a way of their own to it: the next line is ssh's as it was.
    config = "proxycommand own %h";
    await lineTo();
    expect(says()).toBe(false);
    mesh.stop();
  });
});
