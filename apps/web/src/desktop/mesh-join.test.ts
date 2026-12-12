import { describe, expect, test } from "bun:test";
import { desktopMeshJoin, meshJoinProblem } from "./mesh-join.ts";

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
    expect(meshJoinProblem({ refused: "invalid" })).toContain("Computer tab");
    expect(meshJoinProblem({ refused: "failed", reason: "this invite was used" })).toBe("this invite was used");
  });
});
