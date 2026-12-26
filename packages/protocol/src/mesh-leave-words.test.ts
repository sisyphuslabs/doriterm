import { describe, expect, test } from "bun:test";
import { meshLeaveWords } from "./mesh-leave-words.ts";

describe("the leave-mesh sentences (#5262)", () => {
  test("Windows names PowerShell; Linux and macOS keep today's words word for word", () => {
    expect(meshLeaveWords(true)).toEqual({
      joinAgain: "To join another one, run this here in PowerShell, then join again:",
      already: "If it was disconnected from the mesh, leave it here first in PowerShell, then add it again.",
    });
    expect(meshLeaveWords(false)).toEqual({
      joinAgain: "To join another one, run this here, then join again:",
      already: "If it was disconnected from the mesh, leave it here first, then add it again.",
    });
  });
});
