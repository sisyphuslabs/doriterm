import type { HcConnection } from "@doriface/client";
import { describe, expect, test } from "bun:test";
import type { MemberEntry } from "../connection/mesh-connections.ts";
import { memoryStore } from "../storage/idb.ts";
import { type BrowserIdentity, loadBrowserIdentity } from "./identity.ts";
import { slotKeys } from "./identity-slots.ts";
import { joinedStore, meshFixture } from "./mesh-fixture.test-support.ts";
import { JoinRefused } from "@doriface/mesh/join";
import { admissionOf } from "./admission.ts";
import { MembershipStore } from "./membership.ts";
import {
  ADMIT_RETRY_MS,
  followRoster,
  followSession,
  leaveMembership,
  refreshFrom,
  type RosterDeps,
  type Wait,
} from "./roster-refresh.ts";

/** Two meshes, and roster deps that record which slot each step ran as instead of opening a session. */
async function twoMeshes() {
  const storage = memoryStore();
  const first = meshFixture(["alpha"]);
  const second = meshFixture(["beta"]);
  const stores = new Map<string, MembershipStore>([
    ["", await joinedStore(storage, first, "")],
    ["b", await joinedStore(storage, second, "b")],
  ]);
  const identities = new Map<string, BrowserIdentity>(
    await Promise.all(
      [...stores.keys()].map(async (slot) => [slot, await loadBrowserIdentity(slotKeys(storage, slot), null)] as const),
    ),
  );
  const calls: { readonly step: string; readonly slot: string }[] = [];
  const slotOf = (identity: BrowserIdentity): string =>
    [...identities].find(([, held]) => held === identity)?.[0] ?? "unknown";
  const deps: RosterDeps = {
    prepare: async (slot) => {
      calls.push({ step: "prepare", slot });
      const store = stores.get(slot);
      if (store === undefined) throw new Error(`no store for ${slot}`);
      return store;
    },
    identity: async (slot) => {
      const identity = identities.get(slot);
      if (identity === undefined) throw new Error(`no identity for ${slot}`);
      return identity;
    },
    talk: async (_member, context) => {
      calls.push({ step: `talk:${context.action}`, slot: slotOf(context.identity) });
      expect(stores.get(slotOf(context.identity))).toBe(context.bundle);
    },
    forget: async (slot) => void calls.push({ step: "forget", slot }),
    bundle: (slot) => stores.get(slot),
    enroll: async () => async () => undefined,
    name: async () => "browser",
  };
  return { first, second, deps, calls };
}

const target = (hostId: string, keySlot?: string) => ({
  hostId,
  hostName: hostId,
  hostKey: "k",
  directUrl: "",
  ...(keySlot === undefined ? {} : { keySlot }),
});

const open = (hostId: string, keySlot?: string): MemberEntry => ({
  target: target(hostId, keySlot),
  state: { phase: "open", connection: {} as unknown as HcConnection, path: "relay" },
});

describe("roster conversations run as the mesh that listed the machine", () => {
  test("a refresh from a machine of the second mesh uses the second mesh's store and keys", async () => {
    const { second, deps, calls } = await twoMeshes();
    await refreshFrom(open(second.hostIds[0] ?? "", "b"), () => true, deps);
    expect(calls).toEqual([
      { step: "prepare", slot: "b" },
      { step: "talk:refresh", slot: "b" },
    ]);
  });

  test("a paired machine is asked as the default identity, as before", async () => {
    const { first, deps, calls } = await twoMeshes();
    await refreshFrom(open(first.hostIds[0] ?? ""), () => true, deps);
    expect(calls.map((call) => call.slot)).toEqual(["", ""]);
  });

  test("leaving the second mesh speaks as it, through its own machine, and forgets only it", async () => {
    const { first, second, deps, calls } = await twoMeshes();
    const entries = [open(first.hostIds[0] ?? ""), open(second.hostIds[0] ?? "", "b")];
    await leaveMembership("b", entries, deps);
    expect(calls).toEqual([
      { step: "talk:leave", slot: "b" },
      { step: "forget", slot: "b" },
    ]);
  });
});

/** A paired machine's roster: refuses `refusals` times with the host's reason, then admits this browser. */
async function pairedBrowser(refusals: number) {
  const storage = memoryStore();
  const mesh = meshFixture(["studio"]);
  const hostId = mesh.hostIds[0] ?? "";
  const identity = await loadBrowserIdentity(slotKeys(storage, ""), null);
  let store = new MembershipStore(storage);
  let talks = 0;
  const deps: RosterDeps = {
    prepare: async () => store,
    identity: async () => identity,
    talk: async () => {
      talks += 1;
      if (talks <= refusals) throw new JoinRefused("not heard from yet: laptop");
      store = await joinedStore(storage, mesh, "");
    },
    forget: async () => undefined,
    bundle: () => store,
    enroll: async () => async () => undefined,
    name: async () => "browser",
  };
  return { hostId, deps, talks: () => talks };
}

/** Waits that run only when the test says, and the delays they were asked for. */
function steppedWaits() {
  const delays: number[] = [];
  let due: (() => void) | undefined;
  let asked = Promise.withResolvers<void>();
  const wait: Wait = (ms, run) => {
    delays.push(ms);
    due = run;
    asked.resolve();
    return () => {
      due = undefined;
    };
  };
  return {
    delays,
    wait,
    scheduled: async () => {
      await asked.promise;
      asked = Promise.withResolvers();
    },
    fire: () => due?.(),
  };
}

describe("a paired machine takes this browser in while its session stays open (#3069)", () => {
  test("a refused admission shows the machine's reason and is asked again, without a reconnect, until it is in", async () => {
    const { hostId, deps, talks } = await pairedBrowser(1);
    const waits = steppedWaits();
    const follow = followSession({ entry: open(hostId), session: {}, live: () => true }, deps, waits.wait);
    await waits.scheduled();
    expect(admissionOf(hostId)).toEqual({ kind: "refused", reason: "not heard from yet: laptop" });
    expect(waits.delays).toEqual([ADMIT_RETRY_MS[0] ?? -1]);
    waits.fire();
    await follow.done;
    expect(talks()).toBe(2);
    expect(admissionOf(hostId)).toBeUndefined();
    expect(waits.delays).toHaveLength(1);
  });

  test("the retries back off and keep going while the session is open", async () => {
    const { hostId, deps } = await pairedBrowser(Number.POSITIVE_INFINITY);
    const waits = steppedWaits();
    const follow = followSession({ entry: open(hostId), session: {}, live: () => true }, deps, waits.wait);
    const retry = async (left: number): Promise<void> => {
      if (left === 0) return;
      await waits.scheduled();
      waits.fire();
      return retry(left - 1);
    };
    await retry(ADMIT_RETRY_MS.length + 1);
    await waits.scheduled();
    follow.stop();
    await follow.done;
    expect(waits.delays).toEqual([...ADMIT_RETRY_MS, ADMIT_RETRY_MS.at(-1) ?? -1, ADMIT_RETRY_MS.at(-1) ?? -1]);
  });

  test("a session that closed is not asked again, and nothing is shown for it", async () => {
    const { hostId, deps, talks } = await pairedBrowser(1);
    const waits = steppedWaits();
    let live = true;
    const follow = followSession(
      { entry: open(hostId), session: {}, live: () => live },
      { ...deps, talk: async (member, context) => ((live = false), deps.talk(member, context)) },
      waits.wait,
    );
    await follow.done;
    expect(talks()).toBe(1);
    expect(waits.delays).toEqual([]);
    expect(admissionOf(hostId)).toBeUndefined();
  });

  test("the desktop app's loopback session to its own computer's host is followed, so that app is taken in too", async () => {
    const { deps } = await pairedBrowser(0);
    const own: MemberEntry = {
      target: { hostId: "", hostName: "", hostKey: "", directUrl: "" },
      state: { phase: "open", connection: {} as unknown as HcConnection, path: "loopback" },
    };
    const talked = Promise.withResolvers<string>();
    const stop = followRoster({ entries: () => [own], subscribe: () => () => true }, (entry) => ({
      ...deps,
      talk: async (member, context) => {
        talked.resolve(entry.state.phase === "open" ? entry.state.path : entry.state.phase);
        return deps.talk(member, context);
      },
    }));
    try {
      expect(await talked.promise).toBe("loopback");
    } finally {
      stop();
    }
  });

  test("a member is refreshed once on its session and never retried", async () => {
    const { first, deps, calls } = await twoMeshes();
    const waits = steppedWaits();
    const follow = followSession(
      { entry: open(first.hostIds[0] ?? ""), session: {}, live: () => true },
      deps,
      waits.wait,
    );
    await follow.done;
    expect(calls.map((call) => call.step)).toEqual(["prepare", "talk:refresh"]);
    expect(waits.delays).toEqual([]);
  });
});
