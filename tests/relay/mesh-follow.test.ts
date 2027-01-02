import { browserInvite, joinComparedBrowser } from "./support/compared-browser.ts";
import { base64urlEncode } from "@doriface/crypto";
import { JOINER_EXPECTS, MeshLines } from "../../packages/mesh/src/join/index.ts";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { connect } from "../../apps/web/src/connection/connect.ts";
import { MeshConnections } from "../../apps/web/src/connection/mesh-connections.ts";
import { DEFAULT_SETTINGS } from "../../apps/web/src/connection/settings.ts";
import { SuitePins } from "../../apps/web/src/connection/suite-pins.ts";
import { ConnectionStore } from "../../apps/web/src/connection/store.ts";
import { loadBrowserIdentity } from "../../apps/web/src/mesh/identity.ts";
import { openRosterSession } from "../../apps/web/src/mesh/join.ts";
import { MembershipStore } from "../../apps/web/src/mesh/membership.ts";
import { reachableTargets } from "../../apps/web/src/mesh/reachable-targets.test-support.ts";
import { exchangeRoster } from "../../apps/web/src/mesh/roster-client.ts";
import { followMeshHeads, HC_STATUS } from "../../apps/web/src/mesh/roster-follow.ts";
import { memoryStore } from "../../apps/web/src/storage/idb.ts";
import { untilFullMesh } from "./support/mesh/echo.ts";
import type { MeshHost } from "./support/mesh/mesh-host.ts";
import { type Mesh, startMesh, TEARDOWN_MS } from "./support/mesh/mesh.ts";
import { scenario } from "./support/mesh/present.ts";

let mesh: Mesh | undefined;

/** What the browsers showed while the hosts ran; each test checks one part of it. */
let seen:
  | {
      readonly beforeJoin: readonly boolean[];
      readonly listedAfterMs: number;
      readonly awayBeforeOpen: boolean;
      readonly awayAfterOpen: boolean;
    }
  | undefined;

const observed = () => {
  if (seen === undefined) throw new Error("setup failed");
  return seen;
};

/**
 * A browser joined through `a` as the web app runs it: its own keys and membership store, one session to `a` over the
 * relay, and the app's own follower on that session, refreshing through the app's roster conversation.
 */
async function joinedBrowser(a: MeshHost, relayUrl: string, name: string) {
  const storage = memoryStore();
  const identity = await loadBrowserIdentity(storage, null);
  const keys = {
    signPub: base64urlEncode(identity.card.publicKey),
    devicePub: base64urlEncode(identity.device.publicKey),
  };
  const membership = new MembershipStore(storage, keys);
  const pins = new SuitePins(storage);
  const joined = await joinComparedBrowser(a, await browserInvite(a, relayUrl), name, {
    device: identity.device,
    sign: identity.card,
    membership,
    storage,
  });
  const toA = reachableTargets(joined.members).find((target) => target.hostId === a.hostId);
  if (toA === undefined) throw new Error("a is not among the browser's targets");
  const sessions = new MeshConnections(
    { ...DEFAULT_SETTINGS, relayUrl },
    (settings) =>
      new ConnectionStore(
        settings,
        (target, options) =>
          connect({ ...target, relayUrl }, options, { loadDeviceKey: async () => identity.device, pins }),
        () => undefined,
      ),
  );
  sessions.setViewMembers([toA]);
  const stop = followMeshHeads({
    ...HC_STATUS,
    entries: () => sessions.entries(),
    subscribe: (listener) => sessions.subscribe(listener),
    shown: () => (sessions.state.phase === "open" ? sessions.state.connection : undefined),
    bundle: () => membership,
    refresh: async () => {
      const secure = await openRosterSession({ ...toA, relayUrl }, identity, pins);
      await exchangeRoster(new MeshLines(secure, JOINER_EXPECTS), {
        identity,
        bundle: membership,
        source: toA,
        name,
        action: "refresh",
      });
    },
  });
  const lists = (hostId: string): boolean =>
    membership.snapshot().machines.some((machine) => machine.hostId === hostId);
  return {
    lists,
    open: () => sessions.start(),
    isOpen: () => sessions.state.phase === "open",
    stop: () => {
      stop();
      sessions.stop();
    },
  };
}

scenario(
  "a machine that joins reaches every browser's membership on the sessions they hold (#3271)",
  ["join", "sync"],
  () => {
    // Hosts, joins and sessions take minutes, so they run here, and the tests check what the browsers showed meanwhile.
    beforeAll(async () => {
      const hosts = await startMesh({ names: ["a", "b", "c"] });
      mesh = hosts;
      await hosts.join("a", "b");
      await untilFullMesh(hosts, ["a", "b"]);
      const a = hosts.host("a");
      const c = hosts.host("c");
      const relayUrl = hosts.relay?.url ?? a.tap?.url ?? "";
      const phone = await joinedBrowser(a, relayUrl, "pixel-9");
      const laptop = await joinedBrowser(a, relayUrl, "chrome-on-macos");
      const away = await joinedBrowser(a, relayUrl, "ipad");
      try {
        phone.open();
        laptop.open();
        await hosts.until("both browsers hold a session to a", () => phone.isOpen() && laptop.isOpen());
        const beforeJoin = [phone.lists(c.hostId), laptop.lists(c.hostId)];
        await hosts.join("a", "c");
        const joined = performance.now();
        await hosts.until("both browsers list c", () => phone.lists(c.hostId) && laptop.lists(c.hostId), 30_000);
        const listedAfterMs = performance.now() - joined;
        const awayBeforeOpen = away.lists(c.hostId);
        away.open();
        await hosts.until("the browser that was away lists c", () => away.lists(c.hostId), 30_000);
        seen = { beforeJoin, listedAfterMs, awayBeforeOpen, awayAfterOpen: away.lists(c.hostId) };
      } finally {
        phone.stop();
        laptop.stop();
        away.stop();
      }
    }, 300_000);

    afterAll(async () => {
      const receipt = await mesh?.dispose();
      expect([receipt?.alive, receipt?.listening]).toEqual([[], []]);
    }, TEARDOWN_MS);

    test("two browsers with a session open list c within 1.5 s of its join, on the sessions they already held", () => {
      const { beforeJoin, listedAfterMs } = observed();
      expect(beforeJoin).toEqual([false, false]);
      expect(listedAfterMs).toBeLessThan(1_500);
    });

    test("a browser whose session was down during the join lists c once its session opens", () => {
      const { awayBeforeOpen, awayAfterOpen } = observed();
      expect([awayBeforeOpen, awayAfterOpen]).toEqual([false, true]);
    });
  },
);
