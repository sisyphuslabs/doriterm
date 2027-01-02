import { describe, expect, test } from "bun:test";
import { DIAL_LIMITS, DialPolicy, type DueReason, type Grant } from "./dial-policy.ts";
import { MemberGates } from "./member-gates.ts";
import { FakeClock, seededRandom } from "./testing/fake-clock.ts";

function policy(): { clock: FakeClock; dials: DialPolicy; due: { member: string; reason: DueReason; at: number }[] } {
  const clock = new FakeClock();
  const due: { member: string; reason: DueReason; at: number }[] = [];
  const dials = new DialPolicy({
    clock,
    random: seededRandom(3),
    onDue: (member, reason) => due.push({ member, reason, at: clock.now() }),
  });
  return { clock, dials, due };
}

const granted = (grant: Grant | undefined): boolean => grant?.ok === true;

/** When each probe came due. */
const probes = (due: readonly { reason: DueReason; at: number }[]): readonly number[] =>
  due.filter((entry) => entry.reason === "probe").map((entry) => entry.at);

/** Takes `count` tokens at once: each acquire is charged synchronously while the window has room. */
const fill = async (dials: DialPolicy, count: number): Promise<readonly Grant[]> =>
  Promise.all(Array.from({ length: count }, (_, i) => dials.acquire(`m${i}`, "push")));

describe("the dial budget (S-4)", () => {
  test("12 relay upgrades per sliding 60 s: the 13th waits for the oldest to leave the window", async () => {
    const { clock, dials } = policy();
    expect((await fill(dials, 12)).every(granted)).toBe(true);
    let thirteenth: Grant | undefined;
    void dials.acquire("m12", "push").then((grant) => (thirteenth = grant));
    await clock.advance(59_999);
    expect(thirteenth).toBeUndefined();
    await clock.advance(1);
    expect(granted(thirteenth)).toBe(true);
  });

  test("waiters are served by priority: a revoke push before a line, whatever came first", async () => {
    const { clock, dials } = policy();
    await fill(dials, 12);
    const order: string[] = [];
    void dials.acquire("line-target", "line").then(() => order.push("line"));
    void dials.acquire("revoked", "revoke-push").then(() => order.push("revoke-push"));
    await clock.advance(60_000);
    expect(order).toEqual(["revoke-push", "line"]);
  });

  test("a 4429 halves the budget for 10 minutes", async () => {
    const { clock, dials } = policy();
    dials.report("x", 4429);
    expect(dials.budget).toBe(6);
    expect((await fill(dials, 6)).every(granted)).toBe(true);
    const seventh = dials.acquire("m6", "push", { waitMs: 1_000 });
    await clock.advance(1_000);
    expect(await seventh).toEqual({ ok: false, reason: "budget" });
    await clock.advance(600_000);
    expect(dials.budget).toBe(12);
  });

  test("a refused relay pass (4412) gates nothing and halves nothing; the member is due when a new pass arrives", async () => {
    const { dials, due } = policy();
    dials.report("m", 4412);
    expect(dials.budget).toBe(12);
    expect(dials.gate("m")).toBeUndefined();
    expect(granted(await dials.acquire("m", "push"))).toBe(true);
    dials.passRenewed();
    dials.passRenewed();
    expect(due.filter((entry) => entry.member === "m").map((entry) => entry.reason)).toEqual(["pass"]);
  });

  test("a member refused for its pass is due after 30 s when no new pass comes, and only once", async () => {
    const { clock, dials, due } = policy();
    dials.report("m", 4412);
    dials.report("m", 4412);
    await clock.advance(29_999);
    expect(due.filter((entry) => entry.member === "m")).toEqual([]);
    await clock.advance(1);
    expect(due.filter((entry) => entry.member === "m").map((entry) => [entry.reason, entry.at])).toEqual([
      ["pass", 30_000],
    ]);
    dials.passRenewed();
    expect(due.filter((entry) => entry.member === "m")).toHaveLength(1);
  });

  test("a direct (LAN) dial is never charged", async () => {
    const { dials } = policy();
    await fill(dials, 12);
    expect(granted(await dials.acquire("lan", "push", { direct: true }))).toBe(true);
  });
});

describe("gating after 4404 (S-5)", () => {
  test("no redial until presence or a due probe; probes double from 30 s to a 15-minute ceiling", async () => {
    const { clock, dials, due } = policy();
    const starts: number[] = [];
    const miss = async (left: number): Promise<void> => {
      if (left === 0) return;
      dials.report("m", 4404);
      const start = clock.now();
      starts.push(start);
      expect((await dials.acquire("m", "push")).ok).toBe(false);
      await clock.untilTimers(() => due.some((entry) => entry.reason === "probe" && entry.at > start), 900_000);
      expect(granted(await dials.acquire("m", "probe"))).toBe(true);
      return miss(left - 1);
    };
    await miss(7);
    const waits = due.filter((entry) => entry.reason === "probe").map((entry, i) => entry.at - (starts[i] ?? 0));
    expect(waits).toEqual([30_000, 60_000, 120_000, 240_000, 480_000, 900_000, 900_000]);
  });

  test("one that is back brings the others' probes forward, 30 s after their last miss at the earliest (#5404)", async () => {
    const { clock, dials, due } = policy();
    /** Misses each due probe of `member` until `at`. */
    const away = async (member: string, at: number): Promise<void> => {
      if (clock.now() >= at) return;
      await clock.advance(1_000);
      if (dials.gate(member)?.nextAt === clock.now()) dials.report(member, 4404);
      return away(member, at);
    };
    dials.report("far", 4404);
    dials.report("back", 4404);
    await away("far", 150_000);
    // Missed at 0, 30 and 90 s: its next probe is at 210 s.
    expect(dials.gate("far")).toMatchObject({ misses: 3, nextAt: 210_000 });
    dials.report("late", 4404);
    dials.report("back", "connected");
    due.length = 0;
    await clock.advance(DIAL_LIMITS.soonerJitterMs);
    expect(due.map(({ member }) => member)).toEqual(["far"]);
    // Still away: it waits as long as its misses give, not from the start again.
    dials.report("far", 4404);
    expect(dials.gate("far")?.misses).toBe(4);
    expect((dials.gate("far")?.nextAt ?? 0) - clock.now()).toBe(240_000);
    // Missed a moment ago: the first probe's own wait stands.
    expect(dials.gate("late")?.nextAt).toBe(180_000);
  });

  test("a member that answers its line while nobody was offline brings nothing forward", () => {
    const { dials } = policy();
    dials.report("far", 4404);
    dials.report("far", 4404);
    dials.report("near", "connected");
    expect(dials.gate("far")).toMatchObject({ misses: 2, nextAt: 60_000 });
  });

  test("presence ungates the member and asks for a dial within 0-2 s", async () => {
    const { clock, dials, due } = policy();
    dials.report("m", 4404);
    dials.presence("m");
    expect(dials.gate("m")).toBeUndefined();
    await clock.advance(2_000);
    const presence = due.find((entry) => entry.reason === "presence");
    expect(presence?.at).toBeGreaterThanOrEqual(0);
    expect(presence?.at).toBeLessThan(2_000);
    expect(granted(await dials.acquire("m", "push"))).toBe(true);
  });
});

describe("a reached member that refuses a dial is reconnecting before it is offline (#2448)", () => {
  test("it is dialed again 2 s and 5 s after the first refusal, and gated offline only when that dial fails too", async () => {
    const { clock, dials, due } = policy();
    dials.report("m", "connected");
    dials.report("m", 4404);
    expect(dials.gate("m")?.cause).toBe("reconnecting");
    expect(await dials.acquire("m", "push")).toEqual({ ok: false, reason: "reconnecting", nextInMs: 2_000 });
    await clock.advance(2_000);
    expect(granted(await dials.acquire("m", "probe"))).toBe(true);
    dials.report("m", 4404);
    expect(dials.gate("m")?.cause).toBe("reconnecting");
    await clock.advance(3_000);
    expect(probes(due)).toEqual([2_000, 5_000]);
    expect(granted(await dials.acquire("m", "probe"))).toBe(true);
    dials.report("m", 4404);
    expect(dials.gate("m")).toMatchObject({ cause: "offline", misses: 1, nextAt: 35_000 });
  });

  test("a member that answers a retry is reached again: no gate, and no first miss left behind", async () => {
    const { clock, dials } = policy();
    dials.report("m", "connected");
    dials.report("m", 4404);
    await clock.advance(2_000);
    dials.report("m", "connected");
    expect(dials.gate("m")).toBeUndefined();
    expect(dials.unreachableSince("m")).toBeUndefined();
    expect(granted(await dials.acquire("m", "push"))).toBe(true);
  });

  test("a member that was never reached is gated offline at its first refusal, so a start spends no dials on retries", () => {
    const { dials } = policy();
    dials.report("m", 4404);
    expect(dials.gate("m")).toMatchObject({ cause: "offline", misses: 1, nextAt: 30_000 });
  });

  test("a member gated offline that is reached and then refuses gets the grace again", async () => {
    const { clock, dials } = policy();
    dials.report("m", 4404);
    await clock.advance(30_000);
    dials.report("m", "connected");
    dials.report("m", 4404);
    expect(dials.gate("m")).toMatchObject({ cause: "reconnecting", nextAt: 32_000 });
  });

  test("a rate limit met inside the grace does not count the grace's refusals as misses", async () => {
    const { clock, dials } = policy();
    dials.report("m", "connected");
    dials.report("m", 4404);
    dials.report("m", 4429);
    expect(dials.gate("m")).toMatchObject({ cause: "rate-limited", misses: 0 });
    await clock.advance(30_000);
    dials.report("m", 4404);
    expect(dials.gate("m")).toMatchObject({ cause: "offline", misses: 1, nextAt: 60_000 });
  });

  test("a reached member whose first refusal follows a rate limit still gets the grace (#2507)", async () => {
    const { clock, dials } = policy();
    dials.report("m", "connected");
    dials.report("m", 4429);
    await clock.advance(30_000);
    dials.report("m", 4404);
    expect(dials.gate("m")).toMatchObject({ cause: "reconnecting", misses: 1, nextAt: 32_000 });
  });

  test("two refusals at once keep the retry 2 s after the first (#2507)", async () => {
    const { clock, dials, due } = policy();
    dials.report("m", "connected");
    dials.report("m", 4404);
    dials.report("m", 4404);
    expect(dials.gate("m")).toMatchObject({ cause: "reconnecting", nextAt: 2_000 });
    await clock.advance(2_000);
    expect(probes(due)).toEqual([2_000]);
  });

  test("a reached member that refuses this host as revoked (4401) gets no grace (#2507)", () => {
    const { dials } = policy();
    dials.report("m", "connected");
    dials.report("m", 4401);
    expect(dials.gate("m")).toMatchObject({ cause: "offline", misses: 1, nextAt: 30_000 });
  });
});

describe("settle after this host's own outage (S-6)", () => {
  test("lines to members without presence wait 10-20 s; a member that showed presence is dialed at once", async () => {
    const { clock, dials, due } = policy();
    dials.report("quiet", 4404);
    dials.uplinkReturned(() => ["quiet", "seen"], 0);
    dials.presence("seen");
    expect(granted(await dials.acquire("seen", "line"))).toBe(true);
    const waiting = await dials.acquire("quiet", "line");
    expect(waiting.ok === false && waiting.reason).toBe("settling");
    await clock.advance(20_000);
    const settled = due.filter((entry) => entry.reason === "settle");
    expect(settled.map((entry) => entry.member)).toEqual(["quiet"]);
    expect(settled[0]?.at).toBeGreaterThanOrEqual(10_000);
    expect(granted(await dials.acquire("quiet", "line"))).toBe(true);
  });

  test("a member's question reaches it and leaves its line for the end of the settle; after that it is presence", async () => {
    const { clock, dials, due } = policy();
    dials.report("m", 4404);
    dials.uplinkReturned(() => ["m"], clock.now());
    dials.report("m", 4404);
    dials.asked("m");
    expect(dials.gate("m")).toBeUndefined();
    const waiting = await dials.acquire("m", "line");
    expect(waiting.ok === false && waiting.reason).toBe("settling");
    await clock.advance(20_000);
    expect(due.map((entry) => entry.reason)).toEqual(["settle"]);
    dials.asked("m");
    await clock.advance(2_000);
    expect(due.map((entry) => entry.reason)).toEqual(["settle", "presence"]);
  });

  for (const back of ["asked", "presence"] as const)
    test(`one that is back during the settle (${back}) brings the others' probes forward to its end, not into it (#5404)`, async () => {
      const { clock, dials, due } = policy();
      const away = ["a1", "a2", "a3", "a4", "a5"];
      for (const member of ["back", ...away]) for (let miss = 0; miss < 5; miss++) dials.report(member, 4404);
      // Their last miss is more than the first probe's wait ago, and their own next one 420 s away.
      await clock.advance(60_000);
      const returned = clock.now();
      dials.uplinkReturned(() => ["back", ...away], returned - 1_000);
      await clock.advance(1_000);
      dials[back]("back");
      await clock.advance(DIAL_LIMITS.settleMaxMs + DIAL_LIMITS.soonerJitterMs);
      const ended = due.find((entry) => entry.reason === "settle")?.at ?? 0;
      expect(ended).toBeGreaterThanOrEqual(returned + DIAL_LIMITS.settleMinMs);
      const probed = due.filter((entry) => entry.reason === "probe");
      expect(probed.map((entry) => entry.member).toSorted()).toEqual(away);
      for (const { at } of probed) {
        expect(at).toBeGreaterThanOrEqual(ended);
        expect(at).toBeLessThanOrEqual(ended + DIAL_LIMITS.soonerJitterMs);
      }
    });

  for (const [ownProbe, misses, before] of [
    ["long after the settle", 5, 60_000],
    ["inside the settle", 2, 55_000],
  ] as const)
    test(`a probe brought forward just before this host's drop, its own ${ownProbe}, is not due earlier in the settle than that (#5404)`, async () => {
      const { clock, dials, due } = policy();
      dials.report("back", 4404);
      for (let miss = 0; miss < misses; miss++) dials.report("far", 4404);
      const own = dials.gate("far")?.nextAt ?? 0;
      await clock.advance(before);
      dials.presence("back");
      const returned = clock.now();
      expect((dials.gate("far")?.nextAt ?? 0) - returned).toBeLessThanOrEqual(DIAL_LIMITS.soonerJitterMs);
      due.length = 0;
      dials.uplinkReturned(() => ["far"], returned);
      await clock.advance(DIAL_LIMITS.settleMaxMs + DIAL_LIMITS.soonerJitterMs);
      const ended = due.find((entry) => entry.reason === "settle")?.at ?? 0;
      expect(ended).toBeGreaterThanOrEqual(returned + DIAL_LIMITS.settleMinMs);
      const at = probes(due);
      expect(at).toHaveLength(1);
      if (own < ended) expect(at).toEqual([own]);
      else {
        expect(at[0]).toBeGreaterThanOrEqual(ended);
        expect(at[0]).toBeLessThanOrEqual(ended + DIAL_LIMITS.soonerJitterMs);
      }
    });

  test("a probe whose own wait ends inside the settle keeps its time", async () => {
    const { clock, dials, due } = policy();
    dials.report("far", 4404);
    await clock.advance(25_000);
    dials.uplinkReturned(() => ["far"], clock.now());
    await clock.advance(DIAL_LIMITS.settleMaxMs);
    expect(probes(due)).toEqual([30_000]);
  });

  test("a member admitted during the settle is due when it ends, not on a later probe", async () => {
    const { clock, dials, due } = policy();
    const members = ["old"];
    dials.uplinkReturned(() => members, 0);
    members.push("joined");
    const refused = await dials.acquire("joined", "line");
    expect(refused.ok === false && refused.reason).toBe("settling");
    await clock.advance(20_000);
    expect(due.filter((entry) => entry.reason === "settle").map((entry) => entry.member)).toEqual(["old", "joined"]);
  });
});

describe("the budget after this host's own outage (#5584)", () => {
  const members = Array.from({ length: 8 }, (_, i) => `machine${i}`);

  test("dials that failed while this host was offline leave the window: every line is granted after the settle", async () => {
    const { clock, dials } = policy();
    for (const member of members) dials.report(member, "connected");
    const downSince = clock.now();
    // Each lost line is redialed at once, after 2 s and when the 5 s grace ends, and every one of those fails.
    const redial = (): void => {
      for (const member of members) {
        void dials.acquire(member, "line", { waitMs: DIAL_LIMITS.lineWaitMs }).then((grant) => {
          if (grant.ok) dials.report(member, 4404);
          return grant;
        });
      }
    };
    redial();
    await clock.advance(2_000);
    redial();
    await clock.advance(3_000);
    redial();
    await clock.advance(DIAL_LIMITS.lineWaitMs);

    dials.uplinkReturned(() => members, downSince);
    await clock.advance(DIAL_LIMITS.settleMaxMs);
    const lines: Grant[] = [];
    for (const member of members) void dials.acquire(member, "line").then((grant) => lines.push(grant));
    await clock.advance(0);
    expect(lines.filter(granted)).toHaveLength(members.length);
  });

  test("what was dialed before the drop still counts", async () => {
    const { clock, dials } = policy();
    await fill(dials, 12);
    await clock.advance(1_000);
    dials.uplinkReturned(() => [], clock.now());
    const next = dials.acquire("late", "push", { waitMs: 1_000 });
    await clock.advance(1_000);
    expect(await next).toEqual({ ok: false, reason: "budget" });
  });
});

describe("a line refused for the budget (section 8.2, H-D1)", () => {
  test("is due again when the window frees, not on a later probe", async () => {
    const { clock, dials, due } = policy();
    await fill(dials, DIAL_LIMITS.budget);
    const refused = dials.acquire("late", "line", { waitMs: DIAL_LIMITS.lineWaitMs });
    await clock.advance(DIAL_LIMITS.lineWaitMs);
    const grant = await refused;
    expect(grant.ok === false && grant.reason).toBe("budget");
    expect(due.filter((entry) => entry.reason === "budget")).toEqual([]);
    await clock.advance(DIAL_LIMITS.windowMs - DIAL_LIMITS.lineWaitMs);
    expect(due.filter((entry) => entry.reason === "budget")).toEqual([
      { member: "late", reason: "budget", at: DIAL_LIMITS.windowMs },
    ]);
  });
});

describe("a revoked member that refuses the handshake (#2449)", () => {
  test("its refused gate is cleared by presence, should it show any (#2517 review)", () => {
    const { dials } = policy();
    dials.report("m", "refused");
    expect(dials.gate("m")?.cause).toBe("refused");
    dials.presence("m");
    expect(dials.gate("m")).toBeUndefined();
  });
});

describe("timer cancellation and stop()", () => {
  test("MemberGates cancels superseded timers on re-set, reached, forgetSince, and stop", async () => {
    const clock = new FakeClock();
    const fired: string[] = [];
    const gates = new MemberGates(clock, DIAL_LIMITS, (member) => fired.push(member));

    // Repeated gates for the same member keep at most one live timer.
    gates.refused("m1");
    expect(clock.pendingTimers).toBe(1);
    gates.refused("m1");
    gates.missed("m1");
    gates.rateLimited("m1");
    gates.full("m1");
    expect(clock.pendingTimers).toBe(1);

    // Reaching the member cancels its pending timer immediately.
    gates.reached("m1");
    expect(clock.pendingTimers).toBe(0);

    // forgetSince cancels timers for gates set during an outage.
    gates.refused("m2");
    expect(clock.pendingTimers).toBe(1);
    gates.forgetSince(0);
    expect(clock.pendingTimers).toBe(0);

    // stop() cancels remaining long-lived (6-hour) timers and suppresses firing.
    gates.refused("m3");
    gates.refused("m3");
    gates.refused("m3");
    expect(clock.pendingTimers).toBe(1);
    gates.stop();
    expect(clock.pendingTimers).toBe(0);
    await clock.advance(DIAL_LIMITS.refusedMaxMs * 2);
    expect(fired).toEqual([]);
  });

  test("a dial served before its wake is due leaves no wake behind", async () => {
    const { clock, dials } = policy();
    await fill(dials, DIAL_LIMITS.budget - 1);
    const last = await dials.acquire("m1", "push");
    const waiting = dials.acquire("w1", "push");
    expect(clock.pendingTimers).toBe(1);
    dials.release(last.ok ? last.chargedAt : undefined);
    expect(await waiting).toMatchObject({ ok: true });
    expect(clock.pendingTimers).toBe(0);
  });

  test("DialPolicy.stop() cancels wake, budgetWake, passRefused, member, presence, added, settle and waiter timers", async () => {
    const { clock, dials, due } = policy();
    await fill(dials, DIAL_LIMITS.budget);
    // Arms a waiter timer + #wake timer.
    const waiting = dials.acquire("w1", "push", { waitMs: 5_000 });
    // Arms a budgetRefused + #budgetWake timer (via a timed-out line acquire).
    const lineRefused = dials.acquire("b1", "line", { waitMs: 1_000 });
    await clock.advance(1_000);
    expect(await lineRefused).toEqual({ ok: false, reason: "budget" });
    // Arms #passRefused, 6h refused gate, presence, added, and uplinkReturned settle timers.
    dials.report("p1", 4412);
    dials.report("r1", "refused");
    dials.presence("u1");
    dials.added("a1");
    dials.uplinkReturned(() => ["s1"], Number.POSITIVE_INFINITY);
    expect(clock.pendingTimers).toBeGreaterThan(0);

    dials.stop();
    expect(clock.pendingTimers).toBe(0);
    expect(await waiting).toEqual({ ok: false, reason: "budget" });
    await clock.advance(DIAL_LIMITS.refusedMaxMs * 2);
    expect(due).toEqual([]);
  });
});
