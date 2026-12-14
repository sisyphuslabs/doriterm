import { CloseCode } from "@doriface/relay-client";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { seedDevices } from "./support/mesh/devices.ts";
import { type Dialed, dialAs } from "./support/mesh/dial.ts";
import { untilFullMesh } from "./support/mesh/echo.ts";
import { identityOf, mintIdentity } from "./support/mesh/identity.ts";
import { type Mesh, startMesh, TEARDOWN_MS } from "./support/mesh/mesh.ts";
import { scenario } from "./support/mesh/present.ts";
import { isAlive } from "./support/mesh/processes.ts";
import { activeOf, type RelaySessions, relaySessionsOf } from "./support/mesh/sessions.ts";
import { inOrder, times } from "./support/sequential.ts";

const NAMES = ["a", "b"] as const;
const CAP = 32;
/** The issue's bound (#3488): an evicted mesh line is back within a minute of its eviction. */
const BACK_MS = 60_000;
/** Setup, the fill, the cut and heal, the eviction and the return, each bounded by its own wait. */
const SCENARIO_MS = 600_000;
let mesh: Mesh | undefined;
const held: Dialed[] = [];

/** What the scenario saw, asserted by the tests below. */
interface Seen {
  readonly fillerOpen: readonly string[];
  readonly phone: Dialed["kind"];
  readonly afterEviction: RelaySessions | undefined;
  readonly fillerEndedByEviction: boolean;
  readonly whileFull: RelaySessions | undefined;
  readonly backAfterMs: number;
  readonly phoneStillOpen: boolean;
  readonly pidsBefore: readonly number[];
  readonly pidsAfter: readonly number[];
  readonly alive: readonly boolean[];
}
let seen: Seen | undefined;

const observed = (): Seen => {
  if (seen === undefined) throw new Error("the scenario did not run");
  return seen;
};

const rateLimitedCloses = (codes: readonly number[] | undefined): number =>
  (codes ?? []).filter((code) => code === CloseCode.RateLimited).length;

async function run(hosts: Mesh): Promise<Seen> {
  const [a, b] = [hosts.host("a"), hosts.host("b")];
  const pidsBefore = [a.pid(), b.pid()];
  // b's own lines are cut first; sessions held as b's machine key then fill all but one of a's slots, and b's redialed
  // line takes the last one, so it is the newest mesh line on a (a host restores at least one line to a member).
  b.tap?.cut();
  await hosts.until("b's own lines to a ended", async () => activeOf(await relaySessionsOf(a)) === 0);
  const filler = await inOrder(times(CAP - 1), () => dialAs(hosts, identityOf(b), a));
  held.push(...filler);
  const fillerEnded = filler.map(() => false);
  filler.forEach((dialed, index) => {
    if (dialed.kind === "open") void dialed.closed.then(() => (fillerEnded[index] = true));
  });
  b.tap?.heal();
  await hosts.until("b's line back: a has 32 active mesh sessions", async () => {
    const sessions = await relaySessionsOf(a);
    return activeOf(sessions) === CAP && sessions?.devices === 0;
  });

  const phone = mintIdentity();
  seedDevices(a, [{ key: phone.noise.publicKey, name: "phone" }]);
  const refusedBefore = rateLimitedCloses(b.tap?.closeCodes());
  const madeRoom = a.nextLog(/relay: closed mesh session \d+ with 4429/, "a making room for the phone");
  const dialed = await dialAs(hosts, phone, a);
  held.push(dialed);
  await madeRoom;
  const evictedAt = Date.now();
  const afterEviction = await relaySessionsOf(a);
  const fillerEndedByEviction = fillerEnded.includes(true);
  // b's line was the one closed; its redial finds a still full, and a mesh line never takes the phone's slot.
  await hosts.until("b's redial refused 4429 while a is full", () => {
    return rateLimitedCloses(b.tap?.closeCodes()) >= refusedBefore + 2;
  });
  const whileFull = await relaySessionsOf(a);
  const freed = filler[0];
  if (freed?.kind !== "open") throw new Error("no filler session to free");
  freed.close();
  await hosts.until(
    "b's line back on a beside the phone",
    async () => {
      const sessions = await relaySessionsOf(a);
      return sessions?.devices === 1 && sessions.peers === CAP - 1;
    },
    BACK_MS,
  );
  const backAfterMs = Date.now() - evictedAt;
  const phoneStillOpen =
    dialed.kind === "open" && (await Promise.race([dialed.closed.then(() => false), Promise.resolve(true)]));
  const pidsAfter = [a.pid(), b.pid()];
  return {
    fillerOpen: filler.map((each) => each.kind),
    phone: dialed.kind,
    afterEviction,
    fillerEndedByEviction,
    whileFull,
    backAfterMs,
    phoneStillOpen,
    pidsBefore,
    pidsAfter,
    alive: pidsAfter.map(isAlive),
  };
}

scenario(
  "E-PHONE (#3488: a device at a host's 32 active relay sessions takes a mesh line's slot, and the line comes back)",
  ["join", "status", "sync", "bridge"],
  () => {
    beforeAll(async () => {
      mesh = await startMesh({ names: NAMES });
      await mesh.join("a", "b");
      await untilFullMesh(mesh, NAMES);
      seen = await run(mesh);
    }, SCENARIO_MS);

    afterAll(async () => {
      for (const dialed of held) if (dialed.kind === "open") dialed.close();
      const receipt = await mesh?.dispose();
      expect([receipt?.alive, receipt?.listening]).toEqual([[], []]);
    }, TEARDOWN_MS);

    test("31 of a's slots held by b's machine key: every one of them was admitted", () => {
      const { fillerOpen } = observed();
      expect(fillerOpen).toEqual(fillerOpen.map(() => "open"));
    });

    test("a phone is admitted at 32, and only b's newest real line was closed to make room", () => {
      const { phone, afterEviction, fillerEndedByEviction } = observed();
      expect({ phone, afterEviction, fillerEndedByEviction }).toEqual({
        phone: "open",
        afterEviction: { devices: 1, peers: CAP - 1, other: 0 },
        fillerEndedByEviction: false,
      });
    });

    test("b's redial is refused while a is full: a mesh line never takes the phone's slot", () => {
      expect(observed().whileFull).toEqual({ devices: 1, peers: CAP - 1, other: 0 });
    });

    test("once a slot is free, b's line is back within a minute, the phone still open, and neither host crashed (#3455)", () => {
      const { backAfterMs, phoneStillOpen, pidsBefore, pidsAfter, alive } = observed();
      expect(backAfterMs).toBeLessThan(BACK_MS);
      expect(phoneStillOpen).toBe(true);
      expect(pidsAfter).toEqual(pidsBefore);
      expect(alive).toEqual([true, true]);
    });
  },
);
