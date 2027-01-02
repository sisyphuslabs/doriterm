import { describe, expect, test } from "bun:test";
import { terminalDir } from "./terminal-dir.ts";
import { terminalAt } from "./testing/approval-terminal.ts";

const foreground = (cwd: string) => ({ argv: ["vim"], cwd, name: "vim", pid: 9 });

describe("the directory a terminal works in", () => {
  test("the foreground program's directory when it reports one", () => {
    expect(terminalDir({ ...terminalAt("t1", null), foreground: foreground("/repo") })).toBe("/repo");
  });

  test("the terminal's own directory when there is no foreground program", () => {
    expect(terminalDir({ ...terminalAt("t1", null), foreground: null })).toBe("/work");
  });

  test("the terminal's own directory when the foreground program reports an empty one", () => {
    expect(terminalDir({ ...terminalAt("t1", null), foreground: foreground("") })).toBe("/work");
  });
});
