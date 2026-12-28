import { HcConnection } from "@doriface/client";
import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { spawnHcLink } from "../mesh/hc-machines.ts";
import { resolveHcBin } from "../testing/hc-session.ts";
import { type Plan, planCall } from "./one-tool.ts";
import { coreStateDirOf, isWithin } from "./private-paths.ts";

// Runs on each system herdr-core has a build for (windows-private-state.yml runs it on Windows).
// PowerShell alone takes seconds to start on Windows on ARM.
setDefaultTimeout(60_000);
const WINDOWS = process.platform === "win32";
const REFUSED: Plan = { kind: "refused", message: "that path is the host's private state" };
const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0).toReversed()) cleanup();
});

/** Every file under `dir`. */
const filesIn = (dir: string): string[] =>
  existsSync(dir)
    ? readdirSync(dir, { recursive: true, encoding: "utf8" })
        .map((name) => join(dir, name))
        .filter((path) => statSync(path, { throwIfNoEntry: false })?.isFile() === true)
    : [];

/** Windows' own short name for a path, or the path itself where the volume makes none. */
function shortName(path: string): string {
  const ask = "(New-Object -ComObject Scripting.FileSystemObject).GetFile($env:LONG_NAME).ShortPath";
  const run = Bun.spawnSync(["powershell", "-NoProfile", "-NonInteractive", "-Command", ask], {
    env: { ...process.env, LONG_NAME: path },
  });
  return run.stdout.toString().trim();
}

/** The same path through the drive's own share on this machine. */
const shareOf = (path: string): string => `\\\\localhost\\${path[0] ?? "C"}$${path.slice(2)}`;

const opens = (path: string): boolean => {
  try {
    return readFileSync(path, "latin1").includes("SAVED-HERE");
  } catch {
    return false;
  }
};

test("file commands keep out of the state folders of the host and herdr-core, in every spelling", async () => {
  const home = realpathSync.native(mkdtempSync(join(tmpdir(), "dh-cs-")));
  cleanups.push(() => rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const hc = resolveHcBin();
  const session = `state-${crypto.randomUUID().slice(0, 8)}`;
  // No XDG_STATE_HOME: the core goes to this system's own place.
  const { XDG_STATE_HOME: _state, HC_SOCKET: _socket, HC_TERMINAL_ID: _terminal, ...inherited } = process.env;
  const env = {
    ...inherited,
    HOME: home,
    USERPROFILE: home,
    LOCALAPPDATA: join(home, "AppData", "Local"),
    XDG_RUNTIME_DIR: join(home, "run"),
    HC_SESSION: session,
    // The path of the default socket is too long under macOS' temporary folder.
    ...(WINDOWS ? {} : { HC_SOCKET: join(home, "c.sock") }),
  };
  mkdirSync(join(home, "run"), { mode: 0o700 });
  const link = spawnHcLink({ hc, session, env });
  const core = await HcConnection.open(link);
  cleanups.push(() => {
    core.close();
    link.close();
    Bun.spawnSync([hc, "server", "stop"], { env });
  });
  const feed = await core.subscribe();
  const written = new Promise<void>((resolve) => {
    feed.onEvent((event) => {
      if (event.type === "doc" && event.data.name === "marker") resolve();
    });
  });
  await core.call("doc.set", { name: "marker", value: { text: "SAVED-HERE" }, version: 0 });
  await written;

  // The host's own state folder, beside it.
  const hostStateDir = join(home, ".local", "state", "doriface-host");
  mkdirSync(hostStateDir, { recursive: true });
  writeFileSync(join(hostStateDir, "host-key.json"), "SAVED-HERE");

  const coreStateDir = coreStateDirOf(process.platform, env, home);
  // On Windows nobody else reads a file the core holds locked.
  const holding = filesIn(home).filter(opens);
  expect(holding.map((path) => dirname(path)).some((dir) => dir.startsWith(coreStateDir))).toBe(true);
  expect(holding).toContain(join(hostStateDir, "host-key.json"));
  const dirs = [hostStateDir, coreStateDir];
  const context = { stateDirs: [hostStateDir], coreStateDir, home, cwd: home };
  const place = { platform: process.platform, home, cwd: home };
  /** Every name that is not refused, so one run tells them all. */
  const open: string[] = [];
  for (const [index, path] of holding.entries()) {
    const inHome = path.slice(home.length + 1);
    symlinkSync(dirname(path), join(home, `link-${index}`), "dir");
    symlinkSync(dirname(path), join(home, `junction-${index}`), "junction");
    const full = [
      path,
      join(home, `link-${index}`, basename(path)),
      join(home, `junction-${index}`, basename(path)),
      ...(process.platform === "linux" ? [] : [path.toUpperCase()]),
      ...(WINDOWS
        ? [
            path.replaceAll("\\", "/"),
            `\\\\?\\${path}`,
            shortName(path),
            shareOf(path),
            `${path}::$DATA`,
            `${dirname(path)}::$INDEX_ALLOCATION\\${basename(path)}`,
          ]
        : []),
    ];
    if (WINDOWS) {
      expect(shortName(path)).toMatch(/~\d/);
      // What this Windows opens under each of these names, for the log.
      for (const spelled of full) console.log(`${opens(spelled) ? "opens" : "does not open"}: ${spelled}`);
    }
    for (const spelled of [...full, inHome, `~/${inHome}`, ...(WINDOWS ? [`~\\${inHome}`] : [])]) {
      // By the folder itself, whatever the usual names of such folders say.
      if (!isWithin(spelled, dirs, place)) open.push(`by folder: ${spelled}`);
      for (const verb of ["read", "bytes", "stat"])
        if (!Bun.deepEquals(planCall(["file", verb, spelled], context), REFUSED)) open.push(`${verb}: ${spelled}`);
    }
  }
  expect(open).toEqual([]);
  expect(planCall(["file", "read", join(home, "notes.txt")], context).kind).toBe("hc");
});
