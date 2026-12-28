import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateToken } from "./auth.ts";
import { DeviceStore } from "./state/devices.ts";
import { createHcSession, HELLO } from "./testing/hc-session.ts";

/** The CLI starts from a cold transpiler cache, and the core it dials with it. */
setDefaultTimeout(30_000);

const CLI = join(import.meta.dir, "cli.ts");
const TOKEN = generateToken();
const undo: (() => unknown)[] = [];

afterEach(async () => {
  // oxlint-disable-next-line no-await-in-loop -- each step undoes what the next one still needs
  for (const step of undo.splice(0).toReversed()) await step();
});

/**
 * The app as the host sees it: a process that starts the host as the desktop app does, holding its stdin and reading its
 * stderr. It prints the host's pid, then every line the host logs.
 */
const appOf = (args: readonly string[]): string =>
  `const host = require("node:child_process").spawn(${JSON.stringify(process.execPath)}, ${JSON.stringify(args)}, { stdio: ["pipe", "ignore", "pipe"] });
   console.log("PID " + host.pid);
   host.stderr.pipe(process.stdout);`;

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/** Freezes `pid`; false when it has ended by itself, as the host's short-lived children do at any moment. */
const freeze = (pid: number): boolean => {
  try {
    process.kill(pid, "SIGSTOP");
    return true;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ESRCH") return false;
    throw error;
  }
};

async function hostOfKilledApp(
  extra: readonly string[],
  beforeTheKill: (url: string, hcPids: () => number[], stateDir: string) => Promise<void> = async () => {},
) {
  const session = createHcSession("dh-app-gone");
  undo.push(() => session.dispose());
  const stateDir = mkdtempSync(join(tmpdir(), "dh-app-gone-"));
  undo.push(() => rmSync(stateDir, { recursive: true, force: true }));
  const args = [CLI, "--listen", "127.0.0.1:0", "--state-dir", stateDir, "--no-relay", "--hc", session.hc, ...extra];
  const app = Bun.spawn([process.execPath, "-e", appOf(args)], {
    env: { ...process.env, ...session.env, DORIFACE_HOST_TOKEN: TOKEN },
    stdio: ["ignore", "pipe", "inherit"],
  });
  undo.push(() => app.kill("SIGKILL"));
  let text = "";
  const decoder = new TextDecoder();
  const reader = app.stdout.getReader();
  while (!text.includes("listening on")) {
    // oxlint-disable-next-line no-await-in-loop -- the log is one stream, read until the host listens
    const { value, done } = await reader.read();
    if (done) throw new Error(`the host did not start: ${text}`);
    text += decoder.decode(value, { stream: true });
  }
  const pid = Number(/PID (\d+)/.exec(text)?.[1]);
  undo.push(() => alive(pid) && process.kill(pid, "SIGKILL"));
  const children = (): number[] =>
    Bun.spawnSync(["ps", "-axo", "pid=,ppid="])
      .stdout.toString()
      .split("\n")
      .map((line) => line.trim().split(/\s+/).map(Number))
      .flatMap(([child = 0, parent]) => (parent === pid ? [child] : []));
  await beforeTheKill(/listening on (\S+)/.exec(text)?.[1] ?? "", children, stateDir);
  app.kill("SIGKILL");
  await app.exited;
  return pid;
}

/** Whether `pid` is gone within `ms`; its exit has no event here, since the app that was its parent is dead. */
async function goneWithin(pid: number, ms: number): Promise<boolean> {
  const deadline = performance.now() + ms;
  // oxlint-disable-next-line no-await-in-loop -- only its disappearance shows the exit
  while (alive(pid) && performance.now() < deadline) await Bun.sleep(20);
  return !alive(pid);
}

test.skipIf(process.platform === "win32")("a host the app started ends when the app is killed (#5208)", async () => {
  expect(await goneWithin(await hostOfKilledApp(["--exit-with-stdin"]), 10_000)).toBe(true);
});

test.skipIf(process.platform === "win32").each([
  ["the app started notes that an app uses it", ["--exit-with-stdin"], true],
  ["someone started by hand notes no app", [], false],
] as const)("a host %s, by the time it listens", async (_, extra, noted) => {
  let uses: boolean | undefined;
  const pid = await hostOfKilledApp(extra, async (_url, _children, dir) => {
    uses = new DeviceStore(dir).appUses();
  });
  expect(uses).toBe(noted);
  if (!noted) process.kill(pid, "SIGKILL");
});

test.skipIf(process.platform === "win32")("it ends as well when the core answers nothing", async () => {
  const frozen: number[] = [];
  undo.push(() => {
    for (const pid of frozen) if (alive(pid)) process.kill(pid, "SIGKILL");
  });
  const pid = await hostOfKilledApp(["--exit-with-stdin"], async (url, children) => {
    const client = new WebSocket(url, ["doriface.v1", `doriface.token.${TOKEN}`]);
    undo.push(() => client.close());
    await new Promise<void>((resolve, reject) => {
      client.addEventListener("open", () => client.send(HELLO));
      client.addEventListener("message", () => resolve(), { once: true });
      client.addEventListener("error", () => reject(new Error("the host refused the client")));
    });
    frozen.push(...children().filter(freeze));
  });
  expect(frozen.length).toBeGreaterThan(0);
  expect(await goneWithin(pid, 15_000)).toBe(true);
});
