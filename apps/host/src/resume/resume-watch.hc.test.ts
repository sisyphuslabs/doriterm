import { afterAll, describe, expect, test } from "bun:test";
import { HcConnection } from "@doriface/client";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, watch, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { writeFile } from "node:fs/promises";
import { spawnHcLink } from "../mesh/hc-machines.ts";
import { meshProgram } from "../mesh/program.ts";
import { createHcSession, resolveHcBin, stopLeftoverCores } from "../testing/hc-session.ts";
import { readHcVersion } from "../hc-pipe.ts";
import { compareHcVersions } from "@doriface/protocol";
import { ResumeStore } from "./records.ts";
import { type ResumeWatch, resumeWatch } from "./resume-watch.ts";
import { mintToken, TOKEN_VAR } from "./run-tokens.ts";

const scratch = realpathSync(mkdtempSync(join(tmpdir(), "resume-watch-")));
const home = join(scratch, "home");
const work = join(scratch, "work");
mkdirSync(home);
mkdirSync(work);
// A variable only the shell's startup file sets: a resumed program that sees it ran after the startup files.
writeFileSync(join(home, ".bashrc"), "export FROM_RC=yes\nPS1='$ '\n");
const session = createHcSession("resume", { SHELL: "/bin/bash", HOME: home });
const core = { hc: session.hc, session: session.name, env: session.env };
const nativeCore = compareHcVersions(await readHcVersion(resolveHcBin()), "0.1.23") >= 0;
const watches: ResumeWatch[] = [];
afterAll(async () => {
  await Promise.all(watches.map((each) => each.stop()));
  await session.dispose();
  await stopLeftoverCores();
  rmSync(scratch, { recursive: true, force: true });
});

/** The spec's own wrapper ("A wrapper to make any program resume"): reports for its pid, then becomes the program. */
const WRAP = join(scratch, "resume-wrap");
writeFileSync(
  WRAP,
  `#!/bin/sh
if [ -n "$OSC7577_TOKEN" ]; then
  args=$(for a in ${WRAP} "$@"; do printf '%s' "$a" | base64 | tr -d '\\n'; echo; done | paste -sd, -)
  body=$(printf 'pid=%s:time=%s:argv=%s' "$$" "$(date +%s)" "$args")
  mac=$(printf '%s:%s' "$body" "$OSC7577_TOKEN" | { sha256sum 2>/dev/null || shasum -a 256; } | cut -c1-64)
  printf '\\033]7577;%s:mac=%s\\033\\\\' "$body" "$mac" > /dev/tty
fi
unset OSC7577_TOKEN
exec "$@"
`,
  { mode: 0o755 },
);
/** The program resumed: writes where it runs, what the startup file set, and each argument it got, then waits. */
const RECORDER = join(scratch, "recorder");
writeFileSync(
  RECORDER,
  `#!/bin/sh
out=$1; shift
{ printf 'pwd=%s\\n' "$PWD"; printf 'rc=%s\\n' "$FROM_RC"; for a in "$@"; do printf 'arg=%s\\n' "$a"; done; } > "$out.tmp"
mv "$out.tmp" "$out"
exec sleep 600
`,
  { mode: 0o755 },
);

/** Resolves once `check` holds, looking again on every change in `dir`; fails after `ms`. */
function until(dir: string, check: () => boolean, ms = 4_500): Promise<void> {
  if (check()) return Promise.resolve();
  const done = Promise.withResolvers<void>();
  const watcher = watch(dir, { recursive: true }, () => {
    if (check()) done.resolve();
  });
  const timer = setTimeout(() => done.reject(new Error(`not reached in ${ms} ms: ${check.toString()}`)), ms);
  // A change between the first look and the watch starting fires no event: look again now the watch is on.
  if (check()) done.resolve();
  return done.promise.finally(() => {
    clearTimeout(timer);
    watcher.close();
  });
}

/**
 * The core-stop test's events arrive on a host the whole suite is loading, where the resumed program's return — a
 * fresh core, a shell, and the wrapper's helper processes — takes many times its idle time; the 4.5 s default bound
 * rejected it mid-return. 10 s, as the suite's other real-core waits (host-stop-launch.hc.test.ts).
 */
const CORE_STOP_MS = 10_000;
/** A passing run may sit in any of the four CORE_STOP_MS-bound waits, so the test's deadline is their sum plus a
 * margin for the chains between them: derived from those bounds, it moves when they move. */
const CORE_STOP_TEST_MS = 4 * CORE_STOP_MS + 5_000;

let states = 0;
/** A watch over a fresh (or the given) state dir, with the addresses it watches and the lines it logged. */
function startWatch(stateDir = join(scratch, `state-${(states += 1)}`)) {
  mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  const logs: string[] = [];
  const watching = new Map<string, () => void>();
  const watched = new Set<string>();
  const instance = resumeWatch({
    core,
    stateDir,
    program: meshProgram(stateDir),
    shell: "/bin/bash",
    log: (line) => logs.push(line),
    sweepMs: 100,
    ownerExitGraceMs: 200,
    onWatching: (address) => {
      watched.add(address);
      watching.get(address)?.();
    },
  });
  watches.push(instance);
  const store = (): ResumeStore => ResumeStore.open(join(stateDir, "resume"));
  const isWatching = (address: string): Promise<void> => {
    if (watched.has(address)) return Promise.resolve();
    const done = Promise.withResolvers<void>();
    watching.set(address, done.resolve);
    return done.promise;
  };
  return { instance, stateDir, logs, store, isWatching };
}

/**
 * Starts a terminal with a token, as a client's run through the host does, and has `watch` watch it: the user's shell,
 * or `argv` as its first process.
 */
async function tokenedShell(
  connection: HcConnection,
  watcher: ReturnType<typeof startWatch>,
  name: string,
  argv?: readonly string[],
) {
  const token = mintToken();
  const env = { TERM: "xterm-256color", [TOKEN_VAR]: token };
  const terminal = await connection.call("terminal.run", {
    name,
    cwd: work,
    env,
    ...(argv === undefined ? {} : { argv: [...argv] }),
  });
  watcher.instance.started({ address: terminal.address, token, name, env: { TERM: "xterm-256color" } });
  await watcher.isWatching(terminal.address);
  return { address: terminal.address, token };
}

const typeLine = (connection: HcConnection, terminal: string, words: readonly string[]) =>
  connection.call("terminal.send", { terminal, text: words.map((word) => `'${word}'`).join(" ") });

/** Stops the core as the session's own stopCore does: it closes every connection, and ends every terminal, as it goes. */
async function stopCore(): Promise<void> {
  const control = session.connect();
  await control.write(new TextEncoder().encode('{"jsonrpc":"2.0","id":1,"method":"server.stop"}\n'));
  await control.reader.line();
  control.end();
  await control.exited;
}

// herdr-core 0.1.23 implements OSC 7577 resume itself. These tests exercise the legacy host watcher
// against cores that do not own the token, while core-watches.test.ts locks the native delegation path.
describe.skipIf(process.platform === "win32" || nativeCore)("resumeWatch with a real core", () => {
  test("after a reboot the program comes back in the user's shell, its arguments unchanged, and reports again", async () => {
    const first = startWatch();
    let connection = await HcConnection.open(spawnHcLink(core));
    const shell = await tokenedShell(connection, first, "opened-resume1");
    const out = join(scratch, "resumed.txt");
    await typeLine(connection, shell.address, [WRAP, RECORDER, out, "$(touch pwned)", "a; b"]);
    await until(first.stateDir, () => first.store().entry(shell.address)?.record !== undefined);
    await until(scratch, () => existsSync(out));
    expect(first.store().entry(shell.address)?.record).toMatchObject({
      argv: [WRAP, RECORDER, out, "$(touch pwned)", "a; b"],
      cwd: work,
      firstProcess: false,
    });

    // The machine goes down: the host and the core stop, and the terminal with them.
    await first.instance.stop();
    rmSync(out);
    connection.close();
    await stopCore();

    const second = startWatch(first.stateDir);
    await second.instance.ensure();
    await until(scratch, () => existsSync(out));
    expect(readFileSync(out, "utf8")).toBe(`pwd=${work}\nrc=yes\narg=$(touch pwned)\narg=a; b\n`);
    expect(existsSync(join(work, "pwned"))).toBe(false);

    // The old terminal's record was spent; the new terminal has its own token and the wrapper's fresh report.
    const store = second.store();
    expect(store.entry(shell.address)).toBeUndefined();
    const [resumed] = store.addresses();
    expect(resumed).toBeDefined();
    await until(second.stateDir, () => second.store().entry(resumed ?? "")?.record !== undefined);
    expect(second.store().entry(resumed ?? "")?.token).not.toBe(shell.token);
    connection = await HcConnection.open(spawnHcLink(core));
    const terminal = await connection.call("terminal.get", { terminal: resumed ?? "" });
    expect(terminal.argv).toEqual(["/bin/bash"]);
    expect(terminal.name).toBe("opened-resume1");
    expect(second.logs.join("\n")).toContain("resume: resumed");
    connection.close();
  });

  // Ratchet: this test's four waits are events, each bounded at CORE_STOP_MS, so its deadline is their sum plus
  // a margin and moves with those bounds: bun's 5 s default cut it down under load before its own waits could speak.
  test(
    "a core that stops under a running host keeps its records, and they come back with it",
    async () => {
      const watcher = startWatch();
      await watcher.instance.ensure();
      const connection = await HcConnection.open(spawnHcLink(core));
      const out = join(scratch, "kept.txt");
      // The program is the terminal's first process, so neither its start nor its resume waits on a typed line. It starts
      // the moment the run answers, before the host watches its output, so it waits on a FIFO and becomes the wrapper (the
      // same pid: still the first process) only once the test knows the watch is there: a report before it is lost.
      const watched = join(scratch, "core-stop-watched");
      expect(await Bun.spawn(["mkfifo", watched]).exited).toBe(0);
      const gate = `read line < ${watched}; exec "$0" "$@"`;
      const shell = await tokenedShell(connection, watcher, "opened-resume4", ["sh", "-c", gate, WRAP, RECORDER, out]);
      await writeFile(watched, "watched\n");
      await until(watcher.stateDir, () => watcher.store().entry(shell.address)?.record !== undefined, CORE_STOP_MS);
      await until(scratch, () => existsSync(out), CORE_STOP_MS);
      rmSync(out);
      connection.close();

      // The same watch keeps running while the core stops: its owner dies with the core, not by itself. A client comes
      // back once the core is gone, which its socket going away shows; the watch may not have seen its own link close yet.
      await stopCore();
      const socket = session.env["HC_SOCKET"] ?? "";
      await until(dirname(socket), () => !existsSync(socket), CORE_STOP_MS);
      expect(watcher.store().entry(shell.address)?.record?.argv).toEqual([WRAP, RECORDER, out]);

      // A client connects again, the core comes back, and the program with it: ensure settles once the new core
      // serves and the watch has restored its records, and the program's return is the scratch dir's own event.
      await watcher.instance.ensure();
      await until(scratch, () => existsSync(out), CORE_STOP_MS);
      expect(watcher.store().entry(shell.address)).toBeUndefined();
    },
    CORE_STOP_TEST_MS,
  );

  test("a record of another user, or one whose reported directory is gone, is spent and never runs", async () => {
    const stateDir = join(scratch, "seeded-state");
    const seeded = ResumeStore.open(join(stateDir, "resume"));
    const out = join(scratch, "never.txt");
    const record = {
      argv: [RECORDER, out],
      cwd: work,
      cwdReported: false,
      pid: 4242,
      started: "x",
      firstProcess: false,
      time: 1,
      uid: process.getuid?.() ?? 0,
    };
    seeded.track("gone-1", { token: mintToken(), name: null, env: {} });
    seeded.accept("gone-1", { ...record, uid: record.uid + 1 });
    seeded.track("gone-2", { token: mintToken(), name: null, env: {} });
    seeded.accept("gone-2", { ...record, cwd: join(scratch, "deleted"), cwdReported: true });
    const watcher = startWatch(stateDir);
    const connection = await HcConnection.open(spawnHcLink(core));
    const before = (await connection.call("terminal.list", { all: true })).terminals.length;
    await watcher.instance.ensure();
    expect(watcher.store().addresses()).toEqual([]);
    expect((await connection.call("terminal.list", { all: true })).terminals.length).toBe(before);
    expect(watcher.logs.filter((line) => line.includes("not resuming"))).toHaveLength(2);
    expect(existsSync(out)).toBe(false);
    connection.close();
  });

  test("a record that was its terminal's first process comes back as the first process, after the shell's startup", async () => {
    const stateDir = join(scratch, "first-state");
    const seeded = ResumeStore.open(join(stateDir, "resume"));
    const out = join(scratch, "first.txt");
    seeded.track("gone-3", { token: mintToken(), name: null, env: {} });
    seeded.accept("gone-3", {
      argv: [RECORDER, out, "x y"],
      cwd: work,
      cwdReported: true,
      pid: 4243,
      started: "x",
      firstProcess: true,
      time: 1,
      uid: process.getuid?.() ?? 0,
    });
    const watcher = startWatch(stateDir);
    await watcher.instance.ensure();
    await until(scratch, () => existsSync(out));
    expect(readFileSync(out, "utf8")).toBe(`pwd=${work}\nrc=yes\narg=x y\n`);
    const [resumed = ""] = watcher.store().addresses();
    const connection = await HcConnection.open(spawnHcLink(core));
    const terminal = await connection.call("terminal.get", { terminal: resumed });
    expect(terminal.argv.slice(1, 3)).toEqual(["-i", "-c"]);
    connection.close();
  });

  test("an owner that exits while its terminal lives on leaves nothing; a terminal that ends for good is forgotten", async () => {
    const watcher = startWatch();
    await watcher.instance.ensure();
    const connection = await HcConnection.open(spawnHcLink(core));
    try {
      const shell = await tokenedShell(connection, watcher, "opened-resume3");
      // The owner reports, then exits once the test writes a line to its FIFO: its exit is the test's own event.
      const exitLine = join(scratch, "owner-exit");
      expect(await Bun.spawn(["mkfifo", exitLine]).exited).toBe(0);
      await typeLine(connection, shell.address, [WRAP, "sh", "-c", `read line < ${exitLine}`]);
      await until(watcher.stateDir, () => watcher.store().entry(shell.address)?.record !== undefined);
      await writeFile(exitLine, "go\n");
      await until(watcher.stateDir, () => watcher.store().entry(shell.address)?.record === undefined);
      expect(watcher.store().entry(shell.address)).toBeDefined();
      // The terminal ends for good: closed, as a person closing it does.
      await connection.call("terminal.kill", { terminal: shell.address });
      await until(watcher.stateDir, () => watcher.store().entry(shell.address) === undefined);
    } finally {
      connection.close();
    }
  });
});
