import type { HcConnection } from "@doriface/client";
import { JoinRefused } from "@doriface/mesh/join";
import type { MemberEntry } from "../connection/mesh-connections.ts";
import { memoryStore } from "../storage/idb.ts";
import { loadBrowserIdentity } from "./identity.ts";
import { slotKeys } from "./identity-slots.ts";
import { joinedStore, meshFixture } from "./mesh-fixture.test-support.ts";
import { MembershipStore } from "./membership.ts";
import type { RosterDeps, Wait } from "./roster-refresh.ts";

export const target = (hostId: string, keySlot?: string) => ({
  hostId,
  hostName: hostId,
  hostKey: "k",
  directUrl: "",
  ...(keySlot === undefined ? {} : { keySlot }),
});

export const open = (hostId: string, keySlot?: string): MemberEntry => ({
  target: target(hostId, keySlot),
  state: { phase: "open", connection: {} as unknown as HcConnection, path: "relay" },
});

/** A paired machine's roster: refuses `refusals` times with the host's reason, then admits this browser. */
export async function pairedBrowser(refusals: number) {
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
export function steppedWaits() {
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
