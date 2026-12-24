import { memoryLinkPair } from "@doriface/crypto/testing";
import { MAX_PENDING_SESSIONS } from "@doriface/relay-client";
import { describe, expect, test } from "bun:test";
import { Round, ROUND_MACHINES, ROUND_MS } from "./round.ts";
import { FakeClock, seededRandom, settle } from "./testing/fake-clock.ts";
import { MeshNet, type NetHost } from "./testing/mesh-net.ts";
import { meshOf, peer } from "./testing/mesh-peers.ts";

const never = (): Promise<boolean> => new Promise(() => undefined);
const named = (...names: string[]): { readonly signPub: string }[] => names.map((signPub) => ({ signPub }));

function rounds() {
  const clock = new FakeClock();
  const round = new Round(clock, seededRandom(7));
  const over = (): { at: number | undefined } => {
    const waited: { at: number | undefined } = { at: undefined };
    void round.over().then(() => (waited.at = clock.now()));
    return waited;
  };
  return { clock, round, over };
}

describe("a round (section 5.1)", () => {
  test("ends when every member has answered or failed, and nothing waits without one", async () => {
    const { clock, round, over } = rounds();
    await round.over();
    const [first, second] = [Promise.withResolvers<boolean>(), Promise.withResolvers<boolean>()];
    round.run(named("first", "second"), ({ signPub }) => (signPub === "first" ? first : second).promise);
    const waited = over();
    await clock.advance(100);
    first.resolve(true);
    await settle();
    expect(waited.at).toBeUndefined();
    second.reject(new Error("offline"));
    await settle();
    expect([waited.at, round.running]).toEqual([100, false]);
  });

  test("asks one member after another, and does not wait for an answer between", async () => {
    const { clock, round, over } = rounds();
    const asked: string[] = [];
    round.run(named("a", "b", "c"), ({ signPub }) => {
      asked.push(signPub);
      return never();
    });
    const waited = over();
    expect(asked).toHaveLength(1);
    await clock.advance(200);
    expect(asked.toSorted()).toEqual(["a", "b", "c"]);
    await clock.advance(ROUND_MS);
    expect(waited.at).toBe(ROUND_MS);
  });

  test("asks nobody else once it is stopped or another round has begun", async () => {
    const { clock, round } = rounds();
    const asked: string[] = [];
    const run = (name: string): void =>
      round.run(named("a", "b", "c"), () => {
        asked.push(name);
        return never();
      });
    run("first");
    run("second");
    await clock.advance(100);
    round.stop();
    await clock.advance(ROUND_MS);
    expect(asked).toEqual(["first", "second", "second"]);
  });

  test("a session waits for the round that follows a start", async () => {
    const { clock, round, over } = rounds();
    round.await();
    const [early, late] = [over(), Promise.withResolvers<boolean>()];
    await clock.advance(1_000);
    round.run(named("late"), () => late.promise);
    await clock.advance(1_000);
    expect(early.at).toBeUndefined();
    late.resolve(true);
    await settle();
    expect(early.at).toBe(2_000);

    round.run(named("a"), never);
    const waiting = over();
    await clock.advance(ROUND_MS - 1_000);
    round.run(named("a"), never);
    await clock.advance(1_000);
    expect(waiting.at).toBe(2_000 + ROUND_MS);
  });

  test("a member that hung is asked again in every round", async () => {
    const { clock, round, over } = rounds();
    let hangs = true;
    const asked: string[] = [];
    const next = (): { at: number | undefined } => {
      round.run(named("a", "hung"), ({ signPub }) => {
        asked.push(signPub);
        return signPub === "hung" && hangs ? never() : Promise.resolve(true);
      });
      return over();
    };
    const first = next();
    await clock.advance(ROUND_MS);
    const second = next();
    await clock.advance(100);
    expect(first.at).toBe(ROUND_MS);
    expect(second.at).toBeLessThanOrEqual(ROUND_MS + 100);
    expect(asked.toSorted()).toEqual(["a", "a", "hung", "hung"]);

    hangs = false;
    next();
    await clock.advance(100);
    hangs = true;
    const [waits, start] = [next(), clock.now()];
    await clock.advance(ROUND_MS);
    expect(waits.at).toBe(start + ROUND_MS);
  });

  test("a round that is stopped lets go of what waits", async () => {
    const { clock, round, over } = rounds();
    round.run(named("a"), never);
    const waited = over();
    await clock.advance(1_000);
    round.stop();
    await settle();
    expect([waited.at, round.running]).toEqual([1_000, false]);
  });

  test("a round nobody answered says nothing about the members: the next one waits for them", async () => {
    const { clock, round, over } = rounds();
    round.run(named("a", "b"), never);
    await clock.advance(ROUND_MS);
    round.run(named("a", "b"), never);
    const waited = over();
    await clock.advance(ROUND_MS - 1);
    expect(waited.at).toBeUndefined();
  });
});

/** A mesh of `size` machines whose uplinks all answer at the same moment. */
function returning(size: number): { clock: FakeClock; net: MeshNet; hosts: readonly NetHost[] } {
  const clock = new FakeClock();
  const net = new MeshNet(clock, seededRandom(11));
  const members = Array.from({ length: size }, (_, index) => peer(`m${index}`));
  const { records } = meshOf(members);
  return { clock, net, hosts: members.map((member) => net.add(member, records)) };
}

/** Runs one round on `host`; resolves to how long it took. */
const ask = (clock: FakeClock, host: NetHost, seed = 3): Promise<number> => {
  const round = new Round(clock, seededRandom(seed));
  const { gossip } = host;
  round.run(gossip.toAsk(), (member) => gossip.ask(member));
  return round.over().then(() => clock.now());
};

describe("what a round asks the mesh for", () => {
  test("a host has every record another machine held once its round is over", async () => {
    const { clock, net } = returning(4);
    net.offline("m3");
    const joined = net.host("m1").admit(peer("new"));
    await clock.advance(1_000);
    expect(net.host("m3").records()).not.toContainEqual(joined);
    net.online("m3");
    net.offline("m2");
    const asked = ask(clock, net.host("m3"));
    await clock.advance(200);
    await asked;
    expect(net.host("m3").records()).toContainEqual(joined);
  });

  test("machines returning at once open one session for each two of them, and leave people room", async () => {
    const { clock, hosts } = returning(ROUND_MACHINES);
    const ended = Promise.all(hosts.map((host, index) => ask(clock, host, index)));
    await clock.advance(1_000);
    expect(Math.max(...(await ended))).toBeLessThanOrEqual(300);
    expect(hosts.reduce((sum, host) => sum + host.dials.length, 0)).toBe((ROUND_MACHINES * (ROUND_MACHINES - 1)) / 2);
    // Even with every question at one host at once, half of what the relay lets it have unanswered stays free.
    expect(ROUND_MACHINES - 1).toBeLessThan(MAX_PENDING_SESSIONS / 2);
  });

  test("a machine that joins or leaves while a round runs does not hold it", async () => {
    const { clock, net, hosts } = returning(ROUND_MACHINES);
    const [back] = hosts;
    if (back === undefined) throw new Error("no host");
    const during = ask(clock, back);
    const fifth = peer("fifth");
    net.host("m1").admit(fifth);
    await clock.advance(1_000);
    expect(await during).toBeLessThanOrEqual(300);
    expect(back.names()).toContain("fifth");
    expect(back.gossip.toAsk()).toEqual([]);
    net.host("m1").write("revoke", { signPubs: [fifth.signPub], reason: "revoke" });
    await clock.advance(1_000);
    expect(back.gossip.toAsk()).toHaveLength(ROUND_MACHINES - 1);
  });

  test("two machines agree after one of them asked", async () => {
    const { clock, net, hosts } = returning(ROUND_MACHINES);
    const [back] = hosts;
    if (back === undefined) throw new Error("no host");
    net.offline("m0");
    net.host("m1").admit(peer("fifth"));
    await clock.advance(1_000);
    net.online("m0");
    // It asks; the others would not, and answer as ever.
    expect(net.host("m1").gossip.toAsk()).toEqual([]);
    const [asked, start] = [ask(clock, back), clock.now()];
    await clock.advance(1_000);
    expect((await asked) - start).toBeLessThanOrEqual(300);
    expect(back.names()).toContain("fifth");
  });

  test("a member is asked at once even while a push to it waits for the dial budget", async () => {
    const { clock, hosts } = returning(3);
    const [back, member] = hosts;
    if (back === undefined || member === undefined) throw new Error("no host");
    const spent = Array.from({ length: 12 }, () => back.policy.acquire(member.member.signPub, "push"));
    await Promise.all(spent);
    const push = back.gossip.sync(member.member, "push");
    const joined = member.admit(peer("new"));
    const asked = ask(clock, back);
    await clock.advance(100);
    expect(await asked).toBe(100);
    expect(back.records()).toContainEqual(joined);
    await clock.advance(60_000);
    expect(await push).toBe(true);
  });

  test("two machines that dial each other at the same moment keep one session, and both rounds end", async () => {
    const { clock, hosts } = returning(2);
    const [one, two] = hosts;
    if (one === undefined || two === undefined) throw new Error("two hosts");
    const [[aNear, aFar], [bNear, bFar]] = [memoryLinkPair(), memoryLinkPair()];
    const answers = [one.gossip.ask(two.member), two.gossip.ask(one.member)];
    one.gossip.attach(two.member.signPub, one.member.signPub, aNear);
    two.gossip.attach(one.member.signPub, two.member.signPub, bNear);
    two.gossip.attach(one.member.signPub, one.member.signPub, aFar);
    one.gossip.attach(two.member.signPub, two.member.signPub, bFar);
    await Promise.all([...answers, clock.advance(0)]);
    const kept = [one.gossip.session(two.member.signPub), two.gossip.session(one.member.signPub)];
    expect(kept.map((session) => session?.closed)).toEqual([false, false]);
    expect(kept[0]?.dialer).toBe(kept[1]?.dialer);
  });
});
