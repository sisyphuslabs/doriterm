import { describe, expect, test } from "bun:test";
import { base64urlEncode, buildPairingDeepLink, hostIdOf } from "@doriface/crypto";
import { desktopMeshJoin, invitedBy, meshJoinProblem } from "./mesh-join.ts";

const shell = (answer: unknown) => {
  const asked: unknown[][] = [];
  const scope = {
    doriface: {
      meshJoin: async (...args: unknown[]) => {
        asked.push(args);
        return answer;
      },
    },
  };
  return { scope, asked };
};

describe("Join this computer from the page (#3416)", () => {
  test("is absent outside the desktop app and in a shell that predates it", () => {
    expect(desktopMeshJoin({})).toBeNull();
    expect(desktopMeshJoin({ doriface: {} })).toBeNull();
  });

  test("hands the shell the link alone and reads its answer as an untrusted value", async () => {
    const { scope, asked } = shell({ joined: { meshId: "mesh-1", hostId: "self" } });
    expect(await desktopMeshJoin(scope)?.("doriface://pair#x&m=1")).toEqual({ joined: { meshId: "mesh-1" } });
    expect(asked).toEqual([["doriface://pair#x&m=1"]]);
    expect(await desktopMeshJoin(shell({ joined: true }).scope)?.("l")).toEqual({
      refused: "failed",
      reason: "the desktop app returned no answer",
    });
  });

  test("each refusal reads as words to show, and a join as none", () => {
    expect(meshJoinProblem({ joined: { meshId: "m" } })).toBeNull();
    expect(meshJoinProblem({ refused: "gesture" })).toBe("Click Join this computer again.");
    expect(meshJoinProblem({ refused: "gesture" }, "Add this computer")).toBe("Click Add this computer again.");
    expect(meshJoinProblem({ refused: "invalid" })).toContain("Computer tab");
    expect(meshJoinProblem({ refused: "failed", reason: "this invite was used" })).toBe("this invite was used");
  });

  test("an already-member answer keeps its already flag and leave command, which an older host omits", async () => {
    const leave = "doriface-host mesh leave --state-dir '/x'";
    const current = shell({ joined: { meshId: "mesh-1", hostId: "self" }, already: true, leave });
    expect(await desktopMeshJoin(current.scope)?.("l")).toEqual({
      joined: { meshId: "mesh-1" },
      already: true,
      leave,
    });
    const older = shell({ joined: { meshId: "mesh-1", hostId: "self" }, already: true });
    expect(await desktopMeshJoin(older.scope)?.("l")).toEqual({ joined: { meshId: "mesh-1" }, already: true });
  });

  test("a refusal's leave command passes through only as a string", async () => {
    const leave = "doriface-host mesh leave --state-dir '/x'";
    const reason = "this host is in mesh m1 already: run mesh leave first";
    const withLeave = shell({ refused: "failed", reason, leave });
    expect(await desktopMeshJoin(withLeave.scope)?.("l")).toEqual({ refused: "failed", reason, leave });
    const older = shell({ refused: "failed", reason });
    expect(await desktopMeshJoin(older.scope)?.("l")).toEqual({ refused: "failed", reason });
    const wrong = shell({ refused: "failed", reason, leave: 7 });
    expect(await desktopMeshJoin(wrong.scope)?.("l")).toEqual({ refused: "failed", reason });
  });
});

test("an invite is a host's own only with its id and the key its session was opened with", () => {
  const signPub = new Uint8Array(32).fill(3);
  const noiseStaticPub = new Uint8Array(32).fill(4);
  const hostId = hostIdOf(signPub);
  const link = buildPairingDeepLink({
    hostId,
    signPub,
    noiseStaticPub,
    linkSecret: new Uint8Array(32).fill(7),
    relayUrl: "wss://relay.invalid",
    mesh: true,
  });
  const hostKey = base64urlEncode(noiseStaticPub);
  expect(invitedBy(link, { hostId, hostKey })).toBe(true);
  expect(invitedBy(link, { hostId, hostKey: base64urlEncode(signPub) })).toBe(false);
  expect(invitedBy(link, { hostId: "another", hostKey })).toBe(false);
  expect(invitedBy("no invite", { hostId, hostKey })).toBe(false);
});
