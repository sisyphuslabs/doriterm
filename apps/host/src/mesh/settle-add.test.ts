import { expect, test } from "bun:test";
import type { MemberEntry } from "./authorize-index.ts";
import { DialPolicy } from "./dial-policy.ts";
import { MeshDriver } from "./driver.ts";
import { LineGrants } from "./line-grants.ts";
import { Reconciler } from "./reconciler.ts";
import { FakeClock } from "./testing/fake-clock.ts";
import { FakeMachines, hcError } from "./testing/fake-machines.ts";
import { peer } from "./testing/mesh-peers.ts";

const [self, b, c] = [peer("a"), peer("b"), peer("c")];

/** The real policy, driver, line grants and reconciler. Half jitter: a 15 s settle and presence answered after 1 s. */
function host(others: readonly MemberEntry[], random = () => 0.5) {
  const clock = new FakeClock();
  const machines = new FakeMachines(clock);
  const view = { members: [self, ...others], revoked: [] };
  const policy = new DialPolicy({ clock, random, onDue: (key, reason) => void driver.due(key, reason) });
  const lines = new LineGrants({ view: () => view, policy, clock, dial: () => Promise.reject(new Error("no dial")) });
  const reconciler = new Reconciler({
    machines,
    program: "/opt/doriface-host",
    stateDir: "/state",
    selfHostId: self.hostId,
    clock,
    log: () => undefined,
    reserve: (hostId) => lines.reserveAdd(hostId),
    reachedCore: () => b.hcId,
  });
  const driver = new MeshDriver({ reconciler, lines, policy, view });
  const uplinkReturned = () => policy.uplinkReturned(() => others.map((member) => member.signPub), clock.now());
  return { clock, machines, policy, driver, uplinkReturned };
}

test("a quiet member is added when the settle ends, a present one before it, and herdr is asked once for each (#4576)", async () => {
  const { clock, machines, policy, driver, uplinkReturned } = host([b, c]);
  uplinkReturned();
  await driver.start();
  policy.presence(c.signPub);
  await clock.advance(60_000);
  expect(machines.calls).toEqual(["1000 add c", "15000 add b"]);
});

test("a settle timer that fires a fraction early still ends the settle, so the add is not stranded", async () => {
  const { clock, machines, driver, uplinkReturned } = host([b], () => 0.50005);
  const after = clock.after.bind(clock);
  clock.after = (ms, run) => after(Math.floor(ms), run);
  uplinkReturned();
  await driver.start();
  await clock.advance(60_000);
  expect(machines.calls).toEqual(["15000 add b"]);
});

test("a second outage during a settle holds the add to the later settle's end", async () => {
  const { clock, machines, driver, uplinkReturned } = host([b]);
  uplinkReturned();
  await driver.start();
  await clock.advance(5_000);
  uplinkReturned();
  await clock.advance(60_000);
  expect(machines.calls).toEqual(["20000 add b"]);
});

test("a settle between two real failures neither counts as one nor resets their backoff", async () => {
  const { clock, machines, driver, uplinkReturned } = host([b]);
  machines.failAdds.set("b", [hcError("unreachable"), hcError("unreachable")]);
  await driver.start();
  await clock.advance(25_000);
  uplinkReturned();
  await clock.advance(80_000);
  expect(machines.calls).toEqual(["0 add b", "40000 add b", "100000 add b"]);
});

test("a migration that meets the settle removes nothing and runs once it ends", async () => {
  const { clock, machines, driver, uplinkReturned } = host([b]);
  machines.seed({ name: "previous", target: "old", id: b.hcId });
  machines.failAdds.set("b", [hcError("already_added"), hcError("already_added")]);
  const add = machines.add.bind(machines);
  machines.add = (name, via) => {
    if (clock.now() === 0) uplinkReturned();
    return add(name, via);
  };
  await driver.start();
  expect(machines.calls).toEqual(["0 add b"]);
  await clock.advance(60_000);
  expect(machines.calls).toEqual(["0 add b", "15000 add b", "15000 rm previous", "15000 add b"]);
});
