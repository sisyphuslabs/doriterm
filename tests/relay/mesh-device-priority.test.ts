import { CloseCode } from "@doriface/relay-client";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { seedDevices } from "./support/mesh/devices.ts";
import { type Dialed, dialAs } from "./support/mesh/dial.ts";
import { untilFullMesh } from "./support/mesh/echo.ts";
import { identityOf, mintIdentity } from "./support/mesh/identity.ts";
import { type Mesh, startMesh, TEARDOWN_MS } from "./support/mesh/mesh.ts";
import { scenario } from "./support/mesh/present.ts";
import { isAlive } from "./support/mesh/processes.ts";
import { activeOf, relaySessionsOf } from "./support/mesh/sessions.ts";
import { inOrder, times } from "./support/sequential.ts";

const NAMES = ["a", "b"] as const;
const CAP = 32;
/** The issue's bound (#3488): an evicted mesh line is back within a minute of its eviction. */
const BACK_MS = 60_000;
let mesh: Mesh | undefined;
const held: Dialed[] = [];

const running = (): Mesh => {
  if (mesh === undefined) throw new Error("setup failed");
  return mesh;
};

const rateLimitedCloses = (codes: readonly number[] | undefined): number =>
  (codes ?? []).filter((code) => code === CloseCode.RateLimited).length;

scenario(
  "E-PHONE (#3488: a device at a host's 32 active relay sessions takes a mesh line's slot, and the line comes back)",
  ["join", "status", "sync", "bridge"],
  () => {
    beforeAll(async () => {
      mesh = await startMesh({ names: NAMES });
      await mesh.join("a", "b");
      await untilFullMesh(mesh, NAMES);
    }, 300_000);

    afterAll(async () => {
      for (const dialed of held) if (dialed.kind === "open") dialed.close();
      const receipt = await mesh?.dispose();
      expect([receipt?.alive, receipt?.listening]).toEqual([[], []]);
    }, TEARDOWN_MS);

    test("a's 32 slots full of b's mesh sessions: a phone is admitted, b's newest line closes 4429 and is back within a minute", async () => {
      const hosts = running();
      const [a, b] = [hosts.host("a"), hosts.host("b")];
      const pids = [a.pid(), b.pid()];
      // Sessions held as b's machine key fill a's slots; then b's own lines are cut and come back as the newest peers.
      const fill = CAP - activeOf(await relaySessionsOf(a));
      const filler = await inOrder(times(fill), () => dialAs(hosts, identityOf(b), a));
      held.push(...filler);
      expect(filler.map((dialed) => dialed.kind)).toEqual(times(fill).map(() => "open"));
      const fillerEnded = filler.map(() => false);
      filler.forEach((dialed, index) => {
        if (dialed.kind === "open") void dialed.closed.then(() => (fillerEnded[index] = true));
      });
      b.tap?.cut();
      await hosts.until("b's own lines to a ended", async () => activeOf(await relaySessionsOf(a)) < CAP);
      b.tap?.heal();
      await hosts.until("b's lines back: a has 32 active mesh sessions", async () => {
        const sessions = await relaySessionsOf(a);
        return sessions?.peers === CAP && sessions.devices === 0;
      });

      const phone = mintIdentity();
      seedDevices(a, [{ key: phone.noise.publicKey, name: "phone" }]);
      const refusedBefore = rateLimitedCloses(b.tap?.closeCodes());
      const madeRoom = a.nextLog(/relay: closed mesh session \d+ with 4429/, "a making room for the phone");
      const dialed = await dialAs(hosts, phone, a);
      held.push(dialed);
      expect(dialed.kind).toBe("open");
      await madeRoom;
      const evictedAt = Date.now();
      expect(await relaySessionsOf(a)).toEqual({ devices: 1, peers: CAP - 1, other: 0 });
      expect(fillerEnded.includes(true)).toBe(false);

      // b's line was the one closed; its redial finds a still full, and a mesh line never takes the phone's slot.
      await hosts.until("b's redial refused 4429 while a is full", () => {
        return rateLimitedCloses(b.tap?.closeCodes()) >= refusedBefore + 2;
      });
      expect(await relaySessionsOf(a)).toEqual({ devices: 1, peers: CAP - 1, other: 0 });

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
      expect(Date.now() - evictedAt).toBeLessThan(BACK_MS);
      expect(dialed.kind === "open" && (await Promise.race([dialed.closed, Promise.resolve("open")]))).toBe("open");
      // Neither host crashed or restarted on the closed line (#3455): the same processes still run.
      expect([a.pid(), b.pid()]).toEqual(pids);
      expect(pids.map(isAlive)).toEqual([true, true]);
    }, 300_000);
  },
);
