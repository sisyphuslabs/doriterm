import { afterEach, expect, spyOn, test } from "bun:test";
import { exitOf } from "./machine.ts";

// process.kill stands in for the process table: a core that is alive until it is signalled, then gone. The bound is 0,
// so exitOf starts at once with the core still alive.
const PID = 4_000_123;
let kill: { mockRestore(): void } | undefined;

afterEach(() => {
  kill?.mockRestore();
  kill = undefined;
});

function gone(code: string): Error {
  return Object.assign(new Error(code), { code });
}

test("a core SIGKILL reaches is named as killed (#2591)", async () => {
  let alive = true;
  kill = spyOn(process, "kill").mockImplementation((_pid: number, signal?: string | number) => {
    if (signal === "SIGKILL") alive = false;
    else if (!alive) throw gone("ESRCH");
    return true;
  });
  const failure = await exitOf(PID, 0).then(
    () => undefined,
    (error: unknown) => error,
  );
  expect(String(failure)).toContain("so it was killed");
  expect(String(failure)).not.toContain("exited late");
});

test("a core that left just past the bound is named as exited late, not killed (#2591)", async () => {
  let alive = true;
  kill = spyOn(process, "kill").mockImplementation((_pid: number, signal?: string | number) => {
    if (signal === "SIGKILL") {
      // The core left on its own between the last look and the kill: the kill finds no process.
      alive = false;
      throw gone("ESRCH");
    }
    if (!alive) throw gone("ESRCH");
    return true;
  });
  const failure = await exitOf(PID, 0).then(
    () => undefined,
    (error: unknown) => error,
  );
  expect(String(failure)).toContain("exited late");
  expect(String(failure)).not.toContain("so it was killed");
});
