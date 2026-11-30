import { describe, expect, test } from "bun:test";
import type { Terminal } from "@doriface/protocol";
import { NO_TERMINALS } from "../roster/terminals-state.ts";
import { lastContact, stillRunning, stillRunningDetail } from "./machine-offline-copy.ts";

const terminal = (address: string, finished_ms: number | null = null): Terminal =>
  ({ address, argv: ["zsh"], cols: 80, created_ms: 0, cwd: "~", labels: {}, finished_ms }) as Terminal;

describe("an unreachable machine's pane", () => {
  test("counts only that machine's terminals still running, and nothing before the core's first answer", () => {
    const terminals = [terminal("build-box/t1"), terminal("build-box/t2"), terminal("build-box/t3", 5), terminal("studio/t1")];
    expect(stillRunning({ ...NO_TERMINALS, loaded: true, terminals }, "build-box")).toBe(2);
    expect(stillRunning({ ...NO_TERMINALS, terminals }, "build-box")).toBeUndefined();
  });

  test("never says the work is gone: an unknown count still says the terminals keep running", () => {
    expect(stillRunningDetail(2)).toStartWith("Its 2 terminals are still running there.");
    expect(stillRunningDetail(1)).toStartWith("Its terminal is still running there.");
    expect(stillRunningDetail(undefined)).toStartWith("Its terminals keep running there.");
  });

  test("names the last contact in words", () => {
    const now = 10 * 3_600_000;
    expect(lastContact(now - 4 * 60_000, now)).toBe("Last contact 4 minutes ago");
    expect(lastContact(now - 1 * 60_000, now)).toBe("Last contact 1 minute ago");
    expect(lastContact(now - 2 * 3_600_000, now)).toBe("Last contact 2 hours ago");
    expect(lastContact(now - 10_000, now)).toBe("Last contact just now");
  });
});
