import { describe, expect, test } from "bun:test";
import { terminal as listed } from "../roster/fake-core.test-support.ts";
import { restorable, rerunsSafely, STOPPED_BY_RESTART } from "./restorable.ts";

const terminal = (address: string, argv: readonly string[], reason: string) =>
  listed(address, { argv, reason, cwd: "~/api", finished_ms: 100 });

describe("sessions a restart stopped", () => {
  test("lists terminals that went with their core or machine, never ones that exited or were killed", () => {
    const rows = restorable([
      terminal("build-box/t1", ["bun", "run", "dev"], STOPPED_BY_RESTART),
      terminal("build-box/t2", ["zsh"], "exited"),
      terminal("build-box/t3", ["make"], "server_stop"),
      terminal("build-box/t5", ["vim"], "killed"),
    ]);
    expect(rows.map((row) => [row.address, row.machine, row.folder, row.command.join(" ")])).toEqual([
      ["build-box/t1", "build-box", "~/api", "bun run dev"],
      ["build-box/t3", "build-box", "~/api", "make"],
    ]);
  });

  test("re-runs a shell or an agent session, never another command", () => {
    expect(rerunsSafely(["/bin/zsh"])).toBe(true);
    expect(rerunsSafely(["omo"])).toBe(true);
    expect(rerunsSafely(["bun", "run", "deploy"])).toBe(false);
    expect(rerunsSafely([])).toBe(false);
    expect(rerunsSafely(["env", "PS1=$ ", "sh"])).toBe(true);
    expect(rerunsSafely(["/usr/bin/env", "-i", "TERM=x", "bun", "run", "deploy"])).toBe(false);
  });
});
