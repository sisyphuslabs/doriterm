import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { E2E_RUN_DIR, makeRunDir, reapDeadRuns, sweepRunDir } from "./run-dir.ts";

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/** Starts the core of a scratch session under `dir`, as a spec whose dispose never ran leaves it; returns its pid. */
async function leaveCore(dir: string): Promise<number> {
  const hc = process.env["HC_BIN"] || Bun.which("hc") || "hc";
  const env = {
    ...process.env,
    HC_SESSION: "left-by-a-spec",
    HC_SOCKET: join(dir, "c.sock"),
    XDG_STATE_HOME: join(dir, "state"),
    XDG_RUNTIME_DIR: join(dir, "run"),
  };
  const control = Bun.spawn([hc, "connect", "--session", "left-by-a-spec"], { env, stdin: "pipe", stdout: "pipe" });
  await control.stdin.write('{"jsonrpc":"2.0","id":1,"method":"server.status"}\n');
  await control.stdin.flush();
  const reader = control.stdout.getReader();
  const { value } = await reader.read();
  reader.releaseLock();
  await control.stdin.end();
  await control.exited;
  const reply = new TextDecoder().decode(value).split("\n")[0] ?? "";
  const message: unknown = JSON.parse(reply);
  const result = typeof message === "object" && message !== null && "result" in message ? message.result : undefined;
  const pid = typeof result === "object" && result !== null && "pid" in result ? result.pid : undefined;
  if (typeof pid !== "number" || !Number.isSafeInteger(pid) || pid <= 0) {
    throw new Error(`server.status answered no pid: ${reply}`);
  }
  return pid;
}

test("the run's sweep stops a core a spec left under the run's dir, names it, and removes the dir (#470)", async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "dd-run-")));
  const core = await leaveCore(dir);
  try {
    expect(alive(core)).toBe(true);
    const left = await sweepRunDir(dir);
    expect(left).toHaveLength(1);
    expect(left[0]).toStartWith(`pid ${core}: `);
    expect(left[0]).toContain(`(holds ${dir}/`);
    expect(alive(core)).toBe(false);
    expect(existsSync(dir)).toBe(false);
  } finally {
    if (alive(core)) process.kill(core, "SIGKILL");
  }
}, 60_000);

// The hc processes a dead run left are stopped as the sweep above stops them (stopLeftUnder): this covers which dirs go.
test("a run killed before its teardown has its dir removed by the next run, and a live run's is kept (#3245)", async () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "rb-")));
  const make = `import { makeRunDir } from ${JSON.stringify(join(import.meta.dir, "run-dir.ts"))};
console.log(makeRunDir("dd-run-", ${JSON.stringify(base)}));`;
  const killed = Bun.spawn([process.execPath, "-e", make], { stdout: "pipe", stderr: "inherit" });
  const dead = (await new Response(killed.stdout).text()).trim();
  await killed.exited;
  const live = makeRunDir("dd-run-", base);
  try {
    expect(await reapDeadRuns(base)).toEqual([dead]);
    expect(existsSync(dead)).toBe(false);
    expect(existsSync(live)).toBe(true);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("a run that left nothing sweeps nothing and still removes its dir", async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "dd-run-")));
  expect(await sweepRunDir(dir)).toEqual([]);
  expect(existsSync(dir)).toBe(false);
});

const PIN = `import { pinRunDir } from ${JSON.stringify(join(import.meta.dir, "run-dir.ts"))};
const dir = pinRunDir("dd-run-");
console.log(JSON.stringify({ dir, tmp: process.env.TMPDIR, pinned: process.env.${E2E_RUN_DIR} }));`;

async function pinIn(env: Record<string, string | undefined>): Promise<{ dir: string; tmp: string; pinned: string }> {
  const child = Bun.spawn([process.execPath, "-e", PIN], { env, stdout: "pipe", stderr: "inherit" });
  const [text, code] = await Promise.all([new Response(child.stdout).text(), child.exited]);
  if (code !== 0) throw new Error(`pinRunDir exited ${code}`);
  const pin: unknown = JSON.parse(text);
  if (
    typeof pin !== "object" ||
    pin === null ||
    !("dir" in pin) ||
    typeof pin.dir !== "string" ||
    !("tmp" in pin) ||
    typeof pin.tmp !== "string" ||
    !("pinned" in pin) ||
    typeof pin.pinned !== "string"
  ) {
    throw new Error("Invalid pinRunDir response");
  }
  return { dir: pin.dir, tmp: pin.tmp, pinned: pin.pinned };
}

test("a runner pins a new resolved dir as its $TMPDIR; a worker, which inherits the pin, keeps the runner's", async () => {
  const runner = await pinIn({ ...process.env, [E2E_RUN_DIR]: undefined });
  expect(runner.dir).toBe(realpathSync(runner.dir));
  expect(runner.tmp).toBe(runner.dir);
  expect(runner.pinned).toBe(runner.dir);
  expect(await sweepRunDir(runner.dir)).toEqual([]);

  const kept = realpathSync(mkdtempSync(join(tmpdir(), "dd-run-")));
  const worker = await pinIn({ ...process.env, [E2E_RUN_DIR]: kept, TMPDIR: kept });
  expect(worker).toEqual({ dir: kept, tmp: kept, pinned: kept });
  expect(await sweepRunDir(kept)).toEqual([]);
});
