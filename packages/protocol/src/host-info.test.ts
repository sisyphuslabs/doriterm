import { describe, expect, test } from "bun:test";
import { parseSkillRequestDoc, type SkillStatus } from "./agent-skill.ts";
import { hostInfoFor, parseHostInfo, systemName } from "./host-info.ts";

describe("parseHostInfo", () => {
  test.each(["darwin", "linux", "win32"] as const)("reads %s", (os) => {
    expect(parseHostInfo({ v: 1, os })).toEqual({ v: 1, os });
  });

  test("reads the architecture and release a host wrote, and drops members it does not know", () => {
    expect(parseHostInfo({ v: 1, os: "darwin", arch: "arm64", release: "26", gpu: "m5" })).toEqual({
      v: 1,
      os: "darwin",
      arch: "arm64",
      release: "26",
    });
    // A member that is not a short word is dropped, never shown.
    expect(parseHostInfo({ v: 1, os: "linux", arch: 64, release: "" })).toEqual({ v: 1, os: "linux" });
    expect(parseHostInfo({ v: 1, os: "linux", release: "x".repeat(33) })).toEqual({ v: 1, os: "linux" });
  });

  test.each([
    ["no document", null],
    ["another version", { v: 2, os: "darwin" }],
    ["an OS it does not name", { v: 1, os: "freebsd" }],
    ["no OS", { v: 1 }],
    ["a string", "darwin"],
  ])("refuses %s", (_, value) => {
    expect(parseHostInfo(value)).toBeUndefined();
  });
});

describe("the agent skill in the document", () => {
  const skill: SkillStatus = {
    bundled: "0.1.22",
    dirs: [
      { dir: "~/.agents/skills", state: "installed", version: "0.1.22" },
      { dir: "~/.claude/skills", state: "foreign" },
    ],
  };

  test("is read beside the OS", () => {
    expect(parseHostInfo({ v: 1, os: "linux", skill })).toEqual({ v: 1, os: "linux", skill });
  });

  test.each([
    ["a state it does not name", { bundled: "0.1.22", dirs: [{ dir: "~/x", state: "broken" }] }],
    ["no directory list", { bundled: "0.1.22" }],
    ["a numeric version", { bundled: 22, dirs: [] }],
  ])("with %s is dropped, and the OS still read", (_, value) => {
    expect(parseHostInfo({ v: 1, os: "linux", skill: value })).toEqual({ v: 1, os: "linux" });
  });

  test("a request document is read as a request, an answer or an error", () => {
    expect(parseSkillRequestDoc({ request: "r" })).toEqual({ request: "r" });
    expect(parseSkillRequestDoc({ request: "r", done: skill })).toEqual({ request: "r", done: skill });
    expect(parseSkillRequestDoc({ request: "r", error: "no" })).toEqual({ request: "r", error: "no" });
    expect(parseSkillRequestDoc({ request: "" })).toBeUndefined();
    expect(parseSkillRequestDoc(null)).toBeUndefined();
  });
});

describe("hostInfoFor", () => {
  test("names the three OSes a host reports, and none other", () => {
    expect(hostInfoFor("darwin")).toEqual({ v: 1, os: "darwin" });
    expect(hostInfoFor("win32")).toEqual({ v: 1, os: "win32" });
    expect(hostInfoFor("freebsd")).toBeUndefined();
  });

  test("writes the architecture as uname names it and a Mac's release from its Darwin kernel", () => {
    expect(hostInfoFor("darwin", { arch: "arm64", kernel: "25.6.0" })).toEqual({
      v: 1,
      os: "darwin",
      arch: "arm64",
      release: "26",
    });
    expect(hostInfoFor("darwin", { arch: "x64", kernel: "24.1.0" })).toEqual({
      v: 1,
      os: "darwin",
      arch: "x86_64",
      release: "15",
    });
    // Linux's kernel release is not the name people know it by, so it writes none.
    // A name Node does not map is written as it is, never a value read off Object's prototype.
    expect(hostInfoFor("linux", { arch: "constructor" })).toEqual({ v: 1, os: "linux", arch: "constructor" });
    expect(hostInfoFor("linux", { arch: "x64", kernel: "6.8.0-45-generic" })).toEqual({
      v: 1,
      os: "linux",
      arch: "x86_64",
    });
  });
});

test("systemName is the system as a machine list says it", () => {
  expect(systemName({ os: "darwin", release: "26" })).toBe("macOS 26");
  expect(systemName({ os: "linux" })).toBe("Linux");
});
