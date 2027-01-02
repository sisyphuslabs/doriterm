import { describe, expect, test } from "bun:test";
import { fallbacks } from "@doriface/mesh";
import type { MemberEntry } from "../state/authorize-index.ts";
import { DIAL_LIMITS } from "./dial-policy.ts";
import { DialPolicy } from "./dial-policy.ts";
import { type AddReservation, BUDGET_REFUSAL, LineGrants } from "./line-grants.ts";
import { Reconciler } from "./reconciler.ts";
import { FakeClock, seededRandom } from "./testing/fake-clock.ts";
import { FakeMachines, hcError } from "./testing/fake-machines.ts";
import { hostIdFor } from "./testing/hc-mesh.ts";
import { heldLink, helloReply } from "./testing/held-link.ts";

const memberOf = (name: string): MemberEntry => ({
  signPub: `sign-${name}`,
  hostId: hostIdFor(name),
  noisePub: `noise-${name}`,
  devicePub: undefined,
  name,
  hcId: `core-${name}`,
});
const self = memberOf("self");
const b = memberOf("b");
const fallback = fallbacks("b", b.hostId)[0] ?? "";
const view = { members: [self, b], overCap: [], revoked: [] };
const OLD = { name: "b", target: "me@box", via: false, id: "core-b", session: "work" } as const;

function reservations(refused: number | undefined) {
  const log: string[] = [];
  const reserve = (): Promise<AddReservation> => {
    if (log.filter((entry) => entry !== "dropped").length + 1 === refused) {
      log.push("refused");
      return Promise.resolve({ ok: false, code: 4429, reason: BUDGET_REFUSAL });
    }
    log.push("reserved");
    return Promise.resolve({ ok: true, failed: () => void log.push("dropped") });
  };
  return { log, reserve };
}

/**
 * `refused` counts the reservations taken, from 1, and names the one the dial budget refuses. `reached` is the core
 * the line's hello came from: the card's core unless a test says otherwise.
 */
function setup(
  options: {
    refused?: number;
    reached?: string | undefined;
    reachedCore?: (hostId: string) => string | undefined;
  } = {},
) {
  const { refused } = options;
  const reached = "reached" in options ? options.reached : OLD.id;
  const reachedCore = options.reachedCore ?? ((hostId: string) => (hostId === b.hostId ? reached : undefined));
  const clock = new FakeClock();
  const machines = new FakeMachines(clock);
  machines.seed(OLD);
  machines.failAdds.set("b", [hcError("name_taken")]);
  machines.failAdds.set(fallback, [hcError("already_added")]);
  const pairs = reservations(refused);
  const reconciler = new Reconciler({
    machines,
    program: "/opt/doriface-host",
    stateDir: "/state",
    selfHostId: self.hostId,
    clock,
    log: () => undefined,
    reserve: pairs.reserve,
    reachedCore,
  });
  const calls = () => machines.calls.map((call) => call.replace(/^\d+ /, ""));
  const listed = async () => (await machines.list()).map((m) => [m.name, m.target, m.via ?? false, m.session]);
  return { clock, machines, pairs, reconciler, calls, listed };
}

describe("replacing an earlier entry for a member's core never leaves the machine out of the list (#710)", () => {
  test("the migration reserves a whole pair of its own: herdr's probe spent one of the pair that met already_added", async () => {
    const { pairs, reconciler, calls, listed } = setup();
    await reconciler.reconcile(view);
    expect(calls()).toEqual(["add b", `add ${fallback}`, "rm b", "add b"]);
    expect(pairs.log).toEqual(["reserved", "dropped", "reserved", "dropped", "reserved"]);
    expect((await listed()).map(([name]) => name)).toEqual(["b"]);
    expect(reconciler.status.get(b.hostId)).toEqual({ state: "ok", replaced: { name: "b", kind: "ssh" } });
  });

  test("a dial budget with no room removes nothing; another due event waits, the budget's due retries it (#1433, #1470)", async () => {
    const { clock, machines, pairs, reconciler, calls, listed } = setup({ refused: 3 });
    await reconciler.reconcile(view);
    expect(pairs.log).toEqual(["reserved", "dropped", "reserved", "dropped", "refused"]);
    expect(calls()).toEqual(["add b", `add ${fallback}`]);
    expect(await listed()).toEqual([["b", "me@box", false, "work"]]);
    expect(reconciler.status.get(b.hostId)).toEqual({ state: "retrying", reason: BUDGET_REFUSAL });
    await reconciler.reconcile(view);
    await clock.advance(DIAL_LIMITS.probeMaxMs);
    await reconciler.idle();
    expect(calls()).toEqual(["add b", `add ${fallback}`]);
    expect(await listed()).toEqual([["b", "me@box", false, "work"]]);
    machines.failAdds.set("b", [hcError("name_taken")]);
    machines.failAdds.set(fallback, [hcError("already_added")]);
    await reconciler.wake(b.hostId, "budgetAvailable");
    await reconciler.idle();
    expect(calls().slice(2)).toEqual(["add b", `add ${fallback}`, "rm b", "add b"]);
    expect((await listed()).map(([name]) => name)).toEqual(["b"]);
  });

  test("a line that reaches a core other than the card's, both listed, removes neither entry and names both (#1735)", async () => {
    const { machines, reconciler, calls, listed } = setup({ reached: "core-other" });
    machines.seed({ name: "other", target: "me@other", via: false, id: "core-other", session: "work" });
    await reconciler.reconcile(view);
    expect(calls()).toEqual(["add b", `add ${fallback}`]);
    expect(await listed()).toEqual([
      ["b", "me@box", false, "work"],
      ["other", "me@other", false, "work"],
    ]);
    expect(reconciler.status.get(b.hostId)).toEqual({
      state: "stuck",
      reason: "core mismatch: b's line reached core core-other, its card names core core-b",
    });
  });

  test("a line whose hello named no core removes nothing: the entry to replace is not guessed from the card", async () => {
    const { reconciler, calls, listed } = setup({ reached: undefined });
    await reconciler.reconcile(view);
    expect(calls()).toEqual(["add b", `add ${fallback}`]);
    expect(await listed()).toEqual([["b", "me@box", false, "work"]]);
    const status = reconciler.status.get(b.hostId);
    expect(status?.state === "stuck" && status.reason.startsWith("core unknown")).toBe(true);
  });

  test("a second line with no hello read does not reuse the core an earlier line reached: STUCK core unknown, no rm", async () => {
    const [first, second] = [heldLink(), heldLink()];
    const dials = [first, second];
    const policy = new DialPolicy({ clock: new FakeClock(), random: seededRandom(3), onDue: () => undefined });
    const grants = new LineGrants({ view: () => view, policy, dial: () => Promise.resolve(dials.shift() ?? second) });
    const earlier = await grants.grant(b.hostId);
    if (!earlier.ok) throw new Error(earlier.reason);
    earlier.link.onData(() => undefined);
    first.arrive(helloReply(OLD.id));
    const later = await grants.grant(b.hostId);
    if (!later.ok) throw new Error(later.reason);
    later.link.onData(() => undefined);

    const { reconciler, calls, listed } = setup({ reachedCore: (hostId) => grants.reachedCore(hostId) });
    await reconciler.reconcile(view);

    expect(calls()).toEqual(["add b", `add ${fallback}`]);
    expect(await listed()).toEqual([["b", "me@box", false, "work"]]);
    const status = reconciler.status.get(b.hostId);
    expect(status?.state === "stuck" && status.reason.startsWith("core unknown")).toBe(true);
  });

  test("a line that fails to add after the removal puts the earlier entry back as it was, and is retried", async () => {
    const { clock, machines, reconciler, calls, listed } = setup();
    machines.failAdds.set("b", [hcError("name_taken"), hcError("unreachable", "no route")]);
    await reconciler.reconcile(view);
    expect(calls()).toEqual(["add b", `add ${fallback}`, "rm b", "add b", "restore b"]);
    expect(await listed()).toEqual([["b", "me@box", false, "work"]]);
    expect(reconciler.status.get(b.hostId)).toEqual({ state: "retrying", reason: "unreachable: no route" });
    machines.failAdds.set("b", [hcError("name_taken")]);
    machines.failAdds.set(fallback, [hcError("already_added")]);
    await clock.advance(DIAL_LIMITS.probeFirstMs);
    await reconciler.idle();
    expect(calls().slice(5)).toEqual(["add b", `add ${fallback}`, "rm b", "add b"]);
  });

  test("a second already_added after the removal puts the earlier entry back and is STUCK copied core", async () => {
    const { machines, reconciler, calls, listed } = setup();
    machines.failAdds.set("b", [hcError("name_taken"), hcError("already_added")]);
    await reconciler.reconcile(view);
    expect(calls()).toEqual(["add b", `add ${fallback}`, "rm b", "add b", "restore b"]);
    expect(await listed()).toEqual([["b", "me@box", false, "work"]]);
    const status = reconciler.status.get(b.hostId);
    expect(status?.state === "stuck" && status.reason.startsWith("copied core")).toBe(true);
  });

  test("when adding the earlier entry back fails too, status says so and the line is retried", async () => {
    const { machines, reconciler, listed } = setup();
    machines.failAdds.set("b", [hcError("name_taken"), hcError("unreachable", "no route")]);
    machines.failRestores.push(hcError("unreachable", "ssh down"));
    await reconciler.reconcile(view);
    expect(await listed()).toEqual([]);
    expect(reconciler.status.get(b.hostId)).toEqual({
      state: "retrying",
      reason: "unreachable: no route; adding b back failed: ssh down",
    });
  });

  test("a removal herdr refuses gives the reserved pair back, leaves the earlier entry, and is retried (#728)", async () => {
    const { clock, machines, pairs, reconciler, calls, listed } = setup();
    machines.failRms.push(hcError("unreachable", "core busy"));
    await reconciler.reconcile(view);
    expect(calls()).toEqual(["add b", `add ${fallback}`, "rm b"]);
    expect(await listed()).toEqual([["b", "me@box", false, "work"]]);
    expect(pairs.log.at(-1)).toBe("dropped");
    expect(reconciler.status.get(b.hostId)).toEqual({
      state: "retrying",
      reason: "removing b failed: unreachable: core busy",
    });
    machines.failAdds.set("b", [hcError("name_taken")]);
    machines.failAdds.set(fallback, [hcError("already_added")]);
    await clock.advance(DIAL_LIMITS.probeFirstMs);
    await reconciler.idle();
    expect(calls().slice(3)).toEqual(["add b", `add ${fallback}`, "rm b", "add b"]);
    expect((await listed()).map(([name]) => name)).toEqual(["b"]);
    expect(reconciler.status.get(b.hostId)).toEqual({ state: "ok", replaced: { name: "b", kind: "ssh" } });
    // The second round takes a pair for each add and one for the migration; only the line's own add keeps its pair.
    expect(pairs.log.slice(6)).toEqual(["reserved", "dropped", "reserved", "dropped", "reserved"]);
  });

  test("a removal that fails with no answer from herdr, after herdr removed the entry, still names it once the line lands (#1235)", async () => {
    const { clock, machines, reconciler, calls, listed } = setup();
    machines.lateRms.push(new Error("machine.rm timed out"));
    await reconciler.reconcile(view);
    expect(calls()).toEqual(["add b", `add ${fallback}`, "rm b"]);
    expect(await listed()).toEqual([]);
    expect(reconciler.status.get(b.hostId)?.state).toBe("retrying");
    await clock.advance(DIAL_LIMITS.probeFirstMs);
    await reconciler.idle();
    expect(calls().slice(3)).toEqual(["add b"]);
    expect(reconciler.status.get(b.hostId)).toEqual({ state: "ok", replaced: { name: "b", kind: "ssh" } });
  });

  test("a removal herdr refuses names no replaced entry on a later add that lands without a migration", async () => {
    const { clock, machines, reconciler } = setup();
    machines.failRms.push(hcError("busy", "core busy"));
    await reconciler.reconcile(view);
    await machines.rm("b");
    await clock.advance(DIAL_LIMITS.probeFirstMs);
    await reconciler.idle();
    expect(reconciler.status.get(b.hostId)).toEqual({ state: "ok" });
  });

  test("the entry a migration removed is still named once a retried add of the line lands (#728)", async () => {
    const { clock, machines, reconciler } = setup();
    machines.failAdds.set("b", [hcError("name_taken"), hcError("unreachable", "no route")]);
    machines.failRestores.push(hcError("unreachable", "ssh down"));
    await reconciler.reconcile(view);
    expect(reconciler.status.get(b.hostId)?.state).toBe("retrying");
    await clock.advance(DIAL_LIMITS.probeFirstMs);
    await reconciler.idle();
    expect(reconciler.status.get(b.hostId)).toEqual({ state: "ok", replaced: { name: "b", kind: "ssh" } });
  });
});
