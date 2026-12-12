import type { HcConnection } from "@doriface/client";
import { describe, expect, test } from "bun:test";
import type { MemberEntry } from "../connection/mesh-connections.ts";
import { AdmissionEnded, admissionOf } from "./admission.ts";
import {
  ADMIT_RETRY_MS,
  BROWSER_ROSTER,
  followRoster,
  followSession,
  type RosterDeps,
  browserSessionDeps,
  desktopSessionDeps,
  THIS_COMPUTER_ATTEMPTS,
} from "./roster-refresh.ts";
import { open, pairedBrowser, steppedWaits, target } from "./roster-refresh.test-support.ts";

const sessionOn = (path: "loopback" | "relay", hostId: string): MemberEntry => ({
  target: target(hostId),
  state: { phase: "open", connection: {} as unknown as HcConnection, path },
});

describe("the desktop app's loopback session to its own computer's host (#3258)", () => {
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

  test("a refusal that asking again cannot change ends the admission at once, with its reason on show", async () => {
    const { hostId, deps } = await pairedBrowser(0);
    const waits = steppedWaits();
    let talks = 0;
    const decided: RosterDeps = {
      ...deps,
      talk: async () => {
        talks += 1;
        throw new AdmissionEnded("the join was denied on the inviting member");
      },
    };
    const follow = followSession({ entry: open(hostId), session: {}, live: () => true }, decided, waits.wait);
    await follow.done;
    expect(talks).toBe(1);
    expect(waits.delays).toEqual([]);
    expect(admissionOf(hostId)).toEqual({ kind: "refused", reason: "the join was denied on the inviting member" });
  });

  test("the desktop app's own host is asked a bounded number of times, then the last reason stays on show", async () => {
    const { hostId, deps, talks } = await pairedBrowser(Number.POSITIVE_INFINITY);
    const waits = steppedWaits();
    const bounded: RosterDeps = { ...deps, attempts: THIS_COMPUTER_ATTEMPTS };
    const follow = followSession({ entry: open(hostId), session: {}, live: () => true }, bounded, waits.wait);
    const retry = async (left: number): Promise<void> => {
      if (left === 0) return;
      await waits.scheduled();
      waits.fire();
      return retry(left - 1);
    };
    await retry(THIS_COMPUTER_ATTEMPTS - 1);
    await follow.done;
    expect(talks()).toBe(THIS_COMPUTER_ATTEMPTS);
    expect(waits.delays).toEqual(ADMIT_RETRY_MS.slice(0, THIS_COMPUTER_ATTEMPTS - 1));
    expect(admissionOf(hostId)).toEqual({ kind: "refused", reason: "not heard from yet: laptop" });
  });

  test("a browser page leaves its loopback session alone: only the desktop shell's boot takes itself in (#3260)", async () => {
    const { deps } = await pairedBrowser(0);
    const entries = [sessionOn("loopback", "own"), sessionOn("relay", "other")];
    const talked: string[] = [];
    const relayTalked = Promise.withResolvers<void>();
    const stop = followRoster({ entries: () => entries, subscribe: () => () => true }, (entry) => {
      const picked = browserSessionDeps(entry);
      if (picked === undefined) return undefined;
      return {
        ...deps,
        talk: async (member) => {
          talked.push(member.hostId);
          relayTalked.resolve();
        },
      };
    });
    try {
      await relayTalked.promise;
      expect(talked).toEqual(["other"]);
    } finally {
      stop();
    }
  });

  test("only the loopback session, which needs the host's token to open, gets the self-approving roster", () => {
    const connection = {} as unknown as HcConnection;
    const on = (path: "relay" | "direct" | "loopback"): MemberEntry => ({
      target: target("studio"),
      state: { phase: "open", connection, path },
    });
    expect(desktopSessionDeps(on("relay"))).toBe(BROWSER_ROSTER);
    expect(desktopSessionDeps(on("direct"))).toBe(BROWSER_ROSTER);
    const loopback = desktopSessionDeps(on("loopback"));
    expect(loopback.talk).not.toBe(BROWSER_ROSTER.talk);
    expect(loopback.attempts).toBe(THIS_COMPUTER_ATTEMPTS);
  });
});
