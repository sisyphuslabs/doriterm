import { afterAll, beforeAll, expect, test } from "bun:test";
import { DIAL_LIMITS } from "../../apps/host/src/mesh/dial-policy.ts";
import { untilFullMesh } from "./support/mesh/echo.ts";
import { type Mesh, startMesh, TEARDOWN_MS } from "./support/mesh/mesh.ts";
import { scenario } from "./support/mesh/present.ts";
import { viewOf } from "./support/mesh/status.ts";

const NAMES = ["a", "b", "c", "d", "e"] as const;
const SIDE_AB = ["a", "b", "e"] as const;
const SIDE_CD = ["c", "d"] as const;
/**
 * Uplinks stay up, so no return sweep runs: the sides find each other again by probing (section 5.4, at most every
 * 15 minutes), and a found change reaches `machine.list` within 60 s (section 8.2).
 */
const HEAL_MS = 15 * 60_000 + 60_000;
/**
 * A host starts at most 12 relay upgrades in any window of 60 s for its mesh, and adding a machine takes two (docs/transport.md,
 * "Dialing"). The joins before the heal spend them, and a found change is listed within 60 s only when a host has room
 * for the lines and adds that the heal asks of it.
 */
const { windowMs: WINDOW_MS } = DIAL_LIMITS;
const SPENT_AT_HEAL = 4;
let mesh: Mesh | undefined;

const running = (): Mesh => {
  if (mesh === undefined) throw new Error("setup failed");
  return mesh;
};

/** Resolves once no host has dialed more than SPENT_AT_HEAL times within the last window, refused dials included. */
async function untilBudgetFree(hosts: Mesh): Promise<void> {
  const seen = hosts.hosts.map((): number[] => []);
  await hosts.until(
    "every host's dial budget has room again",
    () =>
      hosts.hosts
        .map((host, index) => {
          const at = seen[index] ?? [];
          for (let dialed = at.length; dialed < (host.tap?.dials().length ?? 0); dialed += 1) at.push(Date.now());
          return at.filter((time) => Date.now() - time < WINDOW_MS).length;
        })
        .every((spent) => spent <= SPENT_AT_HEAL),
    3 * WINDOW_MS,
  );
}

/**
 * The view every host converges on: who is a member, under which mesh name. A member's `witnessPool` is left out: it
 * is the host's own reading of who could witness a revoke written there (empty for itself), so it differs per host.
 */
/**
 * The machine name a member gets on a core (design 7.4): its mesh name, unless the name is taken there, then the first
 * fallback, the name cut to 27 characters and the first 4 hostId characters. Every core of this harness runs on one
 * machine and takes its name, so the founder's default mesh name is taken on every other core.
 */
const machineName = (coreName: string, member: { readonly hostId: string; readonly name: string }): string =>
  member.name === coreName ? `${member.name.slice(0, 27)}-${member.hostId.slice(0, 4)}` : member.name;

const viewText = async (hosts: Mesh, name: string): Promise<string> =>
  JSON.stringify((await viewOf(hosts.host(name))).map((member) => ({ hostId: member.hostId, name: member.name })));

scenario(
  "E-PART (a partition between groups, an admit and a rename on either side, heal)",
  ["join", "status", "rename", "bridge", "reconciler", "sync"],
  () => {
    beforeAll(async () => {
      mesh = await startMesh({ names: NAMES });
      await mesh.join("a", "b");
      await mesh.join("a", "c");
      await mesh.join("c", "d");
      await untilFullMesh(mesh, ["a", "b", "c", "d"]);
    }, 300_000);

    afterAll(async () => {
      const receipt = await mesh?.dispose();
      expect([receipt?.alive, receipt?.listening]).toEqual([[], []]);
    }, TEARDOWN_MS);

    test("a admits e while c renames d to d2; after the heal every host has both, one view, and matching machines", async () => {
      const hosts = running();
      const idsOf = (names: readonly string[]): readonly string[] => names.map((name) => hosts.host(name).hostId);
      for (const name of SIDE_AB) hosts.host(name).tap?.block(idsOf(SIDE_CD));
      for (const name of SIDE_CD) hosts.host(name).tap?.block(idsOf(SIDE_AB));
      const e = hosts.host("e").hostId;

      await hosts.join("a", "e");
      expect((await hosts.host("c").cli("mesh", "rename", "d", "d2")).exit).toBe(0);
      await hosts.until("each side has its own change", async () => {
        const ab = await Promise.all(["a", "b"].map((name) => viewText(hosts, name)));
        const cd = await Promise.all(SIDE_CD.map((name) => viewText(hosts, name)));
        return ab.every((view) => view.includes(e)) && cd.every((view) => view.includes('"d2"'));
      });
      const across = await Promise.all([
        ...SIDE_AB.map((name) => viewText(hosts, name)),
        ...SIDE_CD.map((name) => viewText(hosts, name)),
      ]);
      expect(across.slice(0, SIDE_AB.length).some((view) => view.includes('"d2"'))).toBe(false);
      expect(across.slice(SIDE_AB.length).some((view) => view.includes(e))).toBe(false);

      await untilBudgetFree(hosts);
      for (const host of hosts.hosts) host.tap?.heal();
      await hosts.until(
        "one view on all five hosts, with e a member and d named d2",
        async () => {
          const views = await Promise.all(NAMES.map((name) => viewText(hosts, name)));
          return new Set(views).size === 1 && views.every((view) => view.includes(e) && view.includes('"d2"'));
        },
        HEAL_MS,
      );
      await untilFullMesh(hosts, NAMES);
      const view = await viewOf(hosts.host("a"));
      expect(view).toHaveLength(NAMES.length);
      const names = await Promise.all(
        NAMES.map(async (name) =>
          (await (await hosts.core(name)).call("machine.list")).machines.map((machine) => machine.name).toSorted(),
        ),
      );
      const coreNames = await Promise.all(NAMES.map(async (name) => (await hosts.core(name)).hello.core.name));
      expect(names).toEqual(
        NAMES.map((name, index) =>
          view
            .filter((member) => member.hostId !== hosts.host(name).hostId)
            .map((member) => machineName(coreNames[index] ?? "", member))
            .toSorted(),
        ),
      );
    }, 1_200_000);
  },
);
