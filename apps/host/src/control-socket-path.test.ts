import { describe, expect, test } from "bun:test";
import { controlSocketPathLimit, controlSocketPathProblem } from "./control-socket-path.ts";

const stateDirAt = (socketLength: number): string => `/${"a".repeat(socketLength - "/host.sock".length - 1)}`;

describe("the control socket path limit", () => {
  test("macOS allows 104 characters for the socket in the state folder; 105 names the limit and the remedy", () => {
    expect(controlSocketPathLimit("darwin")).toBe(104);
    expect(controlSocketPathProblem(stateDirAt(104), "darwin")).toBeUndefined();
    const over = controlSocketPathProblem(stateDirAt(105), "darwin");
    expect(over?.length).toBe(105);
    expect(over?.limit).toBe(104);
    expect(over?.cause).toBe(
      "The folder for this computer's state has too long a path (105 characters; macOS allows 104 for the socket in it).",
    );
    expect(over?.remedy).toBe("Set DORIFACE_HOST_STATE_DIR to a shorter one.");
    expect(over?.message).toBe(`${over?.cause} ${over?.remedy}`);
  });

  test("Linux allows 107 characters for the socket; 108 names Linux, 107 and the remedy", () => {
    expect(controlSocketPathLimit("linux")).toBe(107);
    expect(controlSocketPathProblem(stateDirAt(107), "linux")).toBeUndefined();
    const over = controlSocketPathProblem(stateDirAt(108), "linux");
    expect(over?.length).toBe(108);
    expect(over?.limit).toBe(107);
    expect(over?.cause).toBe(
      "The folder for this computer's state has too long a path (108 characters; Linux allows 107 for the socket in it).",
    );
    expect(over?.remedy).toBe("Set DORIFACE_HOST_STATE_DIR to a shorter one.");
  });

  test("Windows uses a named pipe, so the Unix socket path limit is not applied there", () => {
    expect(controlSocketPathLimit("win32")).toBeUndefined();
    expect(controlSocketPathProblem(stateDirAt(300), "win32")).toBeUndefined();
  });
});
