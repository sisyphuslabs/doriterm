#!/usr/bin/env bun
/**
 * An update of the real app that is stopped at its worst moment, and Doriterm started afterwards (#5076):
 * proof-keeper-mac.ts <old app without the cure> <old app with it> <new zip>. All are signed with one certificate made
 * on this computer.
 */
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { updateWaits } from "../../src/main/mac-app-keeper.ts";
import { macBundles, previousOf } from "../../src/main/mac-bundles.ts";
import { forgetKey, passwordWindow, SHIPIT } from "./proof-faults-mac.ts";
import {
  feedFor,
  finish,
  need,
  NEXT,
  OLD,
  openOffering,
  type Opened,
  press,
  proofCase,
  record,
  shoot,
  SHOTS,
  sleep,
  told,
  within,
} from "./proof-kit.ts";
import { endPaused, goOn, pauseAt } from "./proof-stepper.ts";
import { openApp, say } from "./terminal.ts";

const [without, withCure, zip] = process.argv.slice(2);
if (without === undefined || withCure === undefined || zip === undefined) throw new Error("two apps and a zip");
const cacheName =
  /updaterCacheDirName: ['"]?([^'"\s]+)/.exec(
    readFileSync(join(withCure, "Contents", "Resources", "app-update.yml"), "utf8"),
  )?.[1] ?? "";
if (cacheName === "") throw new Error("app-update.yml names no cache folder");
/** Only the cases whose name this matches run. */
const only = new RegExp(process.env["PROOF_ONLY"] ?? "");
/** How often each case on another disk runs. */
const ROUNDS = Array.from({ length: Number(process.env["PROOF_ROUNDS"] ?? "1") || 1 }, (_, index) => index + 1);
const temporary = process.env["RUNNER_TEMP"] ?? "/tmp";
const ID = "dev.omo.doriface";
const TAKEN = /nativeUpdater\.update-downloaded/;
const KEPT = /update: kept the running version|could not be kept|cannot be written/;
const MARK = "keeper-proof";
// An app that macOS starts takes this from launchd: only the starts this script asks for look for an update.
process.env["DORITERM_UPDATES"] = "off";
execFileSync("launchctl", ["setenv", "DORITERM_UPDATES", "off"]);

const text = (command: string, ...args: string[]): string =>
  (spawnSync(command, args, { encoding: "utf8" }).stdout ?? "").trim();
const pids = (pattern: string): number[] => text("pgrep", "-f", pattern).split("\n").filter(Boolean).map(Number);
const versionOf = (app: string): string =>
  existsSync(join(app, "Contents", "Info.plist"))
    ? text("defaults", "read", join(app, "Contents", "Info"), "CFBundleShortVersionString")
    : existsSync(app)
      ? "HALF"
      : "GONE";
const exe = (app: string): string => join(app, "Contents", "MacOS", "Doriterm");
const escaped = (path: string): string => path.replaceAll(/[().]/g, "\\$&");
const mainPids = (app: string): number[] => pids(`^${escaped(exe(app))}( |$)`);
const screen = (name: string): void => void spawnSync("screencapture", ["-x", join(SHOTS, `${name}.png`)]);
const waits = (): boolean => updateWaits(join(homedir(), "Library", "Caches"), ID);
function kill(found: readonly number[]): void {
  for (const pid of found) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      say(`${pid} had ended already`);
    }
  }
}
const JOB = `gui/${String(process.getuid?.() ?? 501)}/${ID}.ShipIt`;
/** launchd starts an installer again that was killed, so its job goes first: else one case works on in the next. */
function takeJobAway(): void {
  spawnSync("launchctl", ["bootout", JOB]);
  const deadline = Date.now() + 10_000;
  while (spawnSync("launchctl", ["print", JOB]).status === 0) {
    if (Date.now() > deadline) throw new Error("MISSED: launchd keeps the installer's job");
    Bun.sleepSync(100);
  }
}
function end(app: string): void {
  say(`  the proof ends all of it (${there(app)})`);
  takeJobAway();
  kill([...pids(`${escaped(app)}/Contents/`), ...pids(`${escaped(previousOf(app))}/Contents/`), ...pids("ShipIt")]);
}
const there = (app: string): string =>
  `app ${versionOf(app)}, previous ${versionOf(previousOf(app))}${macBundles.exists(app) && !macBundles.whole(app) ? " (the app is not whole)" : ""}`;

/** A fresh old version in `folder`, on a computer that never had one. */
function fresh(from: string, folder: string): string {
  mkdirSync(folder, { recursive: true });
  const app = join(folder, "Doriterm.app");
  for (const path of [
    app,
    previousOf(app),
    SHIPIT,
    join(homedir(), "Library", "Caches", cacheName),
    join(homedir(), "Library", "Application Support", "doriface"),
    join(homedir(), "Library", "Saved Application State", `${ID}.savedState`),
  ])
    rmSync(path, { recursive: true, force: true });
  // What Squirrel's installer remembers of an installation it has not finished.
  spawnSync("defaults", ["-currentHost", "delete", `${ID}.ShipIt`]);
  // After some crashes macOS holds the next start with a question of its own, whether to open the windows again.
  spawnSync("defaults", ["write", ID, "ApplePersistenceIgnoreState", "-bool", "YES"]);
  // Onto another disk too, where the cure itself never copies.
  execFileSync("/bin/cp", ["-Rp", from, app]);
  forgetKey();
  return app;
}
/** A disk of its own for the app: Squirrel's moves are copies there, and take seconds. */
function disk(name: string, megabytes: number): string {
  const image = join(temporary, `${name}.dmg`);
  rmSync(image, { force: true });
  execFileSync("hdiutil", ["create", "-quiet", "-size", `${megabytes}m`, "-fs", "APFS", "-volname", name, image]);
  execFileSync("hdiutil", ["attach", "-quiet", "-nobrowse", image]);
  return join("/Volumes", name);
}

const feed = await feedFor(zip);
interface Seen {
  readonly seen: string;
  readonly wrong: readonly (string | false)[];
}
async function scenario(name: string, app: () => string, run: (app: string) => Promise<Seen>): Promise<void> {
  if (!only.test(name)) return;
  let used = "";
  let watcher: ReturnType<typeof spawn> | undefined;
  const began = new Date();
  const changes = join(temporary, "changes.txt");
  rmSync(changes, { force: true });
  await proofCase(name, async () => {
    used = app();
    watcher = spawn("bun", [join(import.meta.dir, "proof-watch.ts"), used, previousOf(used), changes], {
      stdio: "ignore",
    });
    const { seen, wrong } = await run(used);
    return { seen, wrong: [...wrong, passwordWindow() && "a password window stands on the screen"] };
  });
  screen(`${name.replaceAll(/[^a-z0-9]+/gi, "-")}-end`);
  await evidence(began, changes, used);
  watcher?.kill();
  if (used !== "") end(used);
  await within(15_000, () => used === "" || mainPids(used).length === 0);
}
/** The old version, with a setting of the person, once Squirrel has the update and its installer waits. */
async function waiting(app: string): Promise<Opened> {
  if (!existsSync(join(app, ...SHIPIT_PROGRAM))) throw new Error("MISSED: the installer does not lie where we look");
  const opened = await openOffering(exe(app), feed);
  await opened.page.evaluate((mark) => localStorage.setItem(mark, "kept"), MARK);
  await need("Squirrel's fetch", 90_000, () => opened.printed(TAKEN) && installers().length > 0);
  // localStorage reaches the disk a moment later.
  await sleep(2_000);
  return opened;
}
const installers = (): number[] => pids("Resources/ShipIt ");
const SHIPIT_PROGRAM = ["Contents", "Frameworks", "Squirrel.framework", "Versions", "A", "Resources", "ShipIt"];
const programs = (app: string): string =>
  `Doriterm's program ${existsSync(exe(app)) ? "there" : "gone"}, the installer's ${existsSync(join(app, ...SHIPIT_PROGRAM)) ? "there" : "gone"}`;
/** What launchd says of the installer's job: only these lines, the rest may name an environment. */
const job = (): string => {
  const uid = String(process.getuid?.() ?? 501);
  const found = ["gui", "user"].map((kind) => text("launchctl", "print", `${kind}/${uid}/${ID}.ShipIt`)).find(Boolean);
  const lines = (found ?? "")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => /^(state|runs|pid|last exit code|last terminating signal|job state) = /.test(line));
  return lines.join(", ") || "launchd knows no such job";
};
/** The parts of a macOS crash report that say what ended the program, and nothing else of it. */
function crash(path: string): string {
  const [, ...body] = readFileSync(path, "utf8").split("\n");
  interface Frame {
    readonly imageIndex: number;
    readonly symbol?: string;
    readonly imageOffset: number;
  }
  const report = JSON.parse(body.join("\n")) as {
    readonly captureTime?: string;
    readonly pid?: number;
    readonly exception?: object;
    readonly termination?: object;
    readonly faultingThread?: number;
    readonly threads?: readonly { readonly frames?: readonly Frame[] }[];
    readonly usedImages?: readonly { readonly name?: string }[];
  };
  const frames = (report.threads?.[report.faultingThread ?? 0]?.frames ?? [])
    .slice(0, 12)
    .map(
      ({ imageIndex, symbol, imageOffset }) =>
        `${report.usedImages?.[imageIndex]?.name ?? "?"} ${symbol ?? `+${imageOffset}`}`,
    );
  return `${report.captureTime} pid ${report.pid} | ${JSON.stringify(report.exception)} | ${JSON.stringify(report.termination)} | ${frames.join(" < ")}`;
}
const short = (line: string): string => line.replaceAll(temporary, "TMP").slice(0, 330);
const at = (part: number): string => String(part).padStart(2, "0");
/** What Squirrel's installer has noted for its next start, by name. */
const remembered = (): string =>
  text("defaults", "-currentHost", "read", `${ID}.ShipIt`)
    .match(/SQRL\w+/g)
    ?.join(", ") ?? "nothing";
/** Whose windows stand on the screen, without their titles. */
const windows = (): string =>
  text(
    "osascript",
    "-l",
    "JavaScript",
    "-e",
    `ObjC.import("CoreGraphics"); const all = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo(1, 0))); all.filter((w) => w.kCGWindowBounds.Width > 150 && w.kCGWindowBounds.Height > 100).map((w) => w.kCGWindowOwnerName + " " + w.kCGWindowOwnerPID + " layer " + w.kCGWindowLayer + " " + w.kCGWindowBounds.Width + "x" + w.kCGWindowBounds.Height).join(" | ")`,
  ) || "none, or macOS did not say";
/** Everything the Mac wrote down about the installer and the app since the case began. */
async function evidence(began: Date, changes: string, app: string): Promise<void> {
  say(`  windows: ${windows()}`);
  // An app that still runs here did not get to its end: what its main thread waits for.
  for (const pid of app === "" ? [] : mainPids(app)) {
    const stack = text("sample", String(pid), "1", "-mayDie").split("\n");
    const main = stack.findIndex((line) => line.includes("main-thread"));
    for (const line of stack
      .slice(main, main + 40)
      .filter((frame) => /AppKit|NSAlert|Persistent|HIServices|Electron|\+ \[|- \[|[-+]\[/.test(frame))
      .slice(0, 14))
      say(`  waits in: ${line.trim().slice(0, 200)}`);
  }
  // macOS writes a crash report some seconds after the crash.
  await sleep(5_000);
  for (const line of existsSync(changes) ? readFileSync(changes, "utf8").split("\n").filter(Boolean) : [])
    say(`  change: ${line}`);
  const log = join(SHIPIT, "ShipIt_stderr.log");
  const written = existsSync(log) ? readFileSync(log, "utf8").split("\n") : ["the installer wrote no log"];
  for (const line of written.filter((entry) => entry !== "" && !/Unrecognized attribute string/.test(entry)))
    say(`  installer: ${short(line)}`);
  const since = `${began.getFullYear()}-${at(began.getMonth() + 1)}-${at(began.getDate())} ${at(began.getHours())}:${at(began.getMinutes())}:${at(began.getSeconds())}`;
  const ask = 'process == "launchd" AND eventMessage CONTAINS "ShipIt"';
  for (const line of text("log", "show", "--start", since, "--style", "compact", "--predicate", ask).split("\n"))
    say(`  launchd: ${short(line)}`);
  say(`  job: ${job()}`);
  say(`  the installer remembers: ${remembered()}`);
  for (const folder of [join(homedir(), "Library", "Logs", "DiagnosticReports"), "/Library/Logs/DiagnosticReports"])
    for (const name of existsSync(folder) ? readdirSync(folder) : []) {
      if (!/^(Doriterm|ShipIt).*\.ips$/.test(name) || statSync(join(folder, name)).mtime < began) continue;
      try {
        say(`  crash ${name}: ${crash(join(folder, name))}`);
      } catch (error) {
        say(`  crash ${name}: not read, ${String(error)}`);
      }
    }
}
/** Quits with the update waiting and pauses its installer at the first of the moments, then the next, up to the last. */
async function pauseInstaller(
  app: string,
  moments: readonly (() => boolean)[],
): Promise<readonly number[] | undefined> {
  const opened = await waiting(app);
  await opened.quit();
  let paused: readonly number[] | undefined;
  for (const moment of moments) {
    if (paused !== undefined) goOn(paused);
    paused = pauseAt(installers, moment, 90_000);
    if (paused === undefined) return undefined;
  }
  return paused;
}
/** Ends the paused installer, and writes down what the Mac does by itself in the time after. */
async function endAndWatch(app: string, paused: readonly number[], ms: number): Promise<string> {
  const before = `${programs(app)}, installer ${paused.join(" ")}`;
  const start = Date.now();
  endPaused(paused);
  const changes: string[] = [];
  while (Date.now() - start < ms) {
    const now = `${versionOf(app)}, installer ${installers().join(" ") || "none"}`;
    if (!changes.at(-1)?.endsWith(now)) changes.push(`${((Date.now() - start) / 1000).toFixed(1)} s: ${now}`);
    // oxlint-disable-next-line no-await-in-loop -- the Mac works outside this process; its state is read again
    await sleep(200);
  }
  return `stopped with ${before} | ${changes.join(" > ")} | then ${programs(app)}; ${there(app)}`;
}
/** Ends the installer in the moment the app is away. */
async function stopHalfWay(app: string, again: () => void, tries: number): Promise<string> {
  for (let attempt = 1; attempt <= tries; attempt++) {
    if (attempt > 1) again();
    // oxlint-disable-next-line no-await-in-loop -- one try after the other, on the same Mac
    const paused = await pauseInstaller(app, [() => !existsSync(app)]);
    // oxlint-disable-next-line no-await-in-loop -- as above
    if (paused !== undefined) return `try ${attempt}: ${await endAndWatch(app, paused, 20_000)}`;
    say(`try ${attempt}: missed; ${there(app)}`);
    end(app);
  }
  throw new Error(`MISSED: the installer was never stopped while the app was away, in ${tries} tries`);
}
const settings = async (app: string): Promise<string> => {
  const page = await openApp(exe(app));
  const kept = await page.evaluate((mark) => localStorage.getItem(mark), MARK);
  await shoot(page, `${versionOf(app)}-${Date.now()}`);
  const session = await page.context().browser()?.newBrowserCDPSession();
  await session?.send("Browser.close").catch(() => undefined);
  await within(20_000, () => mainPids(app).length === 0);
  return kept === "kept" ? "settings kept" : "settings GONE";
};
const NOTE = join(homedir(), "Library", "Application Support", "doriface", "started-versions.json");
/** Doriterm's own note that its page is there: the kept version waits for that, a minute at most. */
function noted(): boolean {
  try {
    const note: unknown = JSON.parse(readFileSync(NOTE, "utf8"));
    return typeof note === "object" && note !== null && "shown" in note && !("opened" in note);
  } catch {
    return false;
  }
}
const SIGN_MS = 60_000;
/** What a person does when Doriterm is gone: opens "Doriterm (previous)". */
async function startPrevious(app: string): Promise<Seen> {
  const copy = previousOf(app);
  if (!existsSync(copy)) return { seen: "there is no previous version to open", wrong: ["nothing to start"] };
  const start = Date.now();
  spawnSync("open", [copy]);
  let shots = 0;
  const back = await within(90_000, () => {
    if (mainPids(copy).length > 0 && shots < 15) screen(`previous-sign-${++shots}`);
    return mainPids(app).length > 0;
  });
  const ms = Date.now() - start;
  screen("previous-sign");
  // Its sign stays until the app has shown its page, a minute at most.
  const pages = new Map<string, number>();
  const see = (what: string, holds: () => boolean): void => {
    if (!pages.has(what) && holds()) pages.set(what, Date.now() - start);
  };
  await within(75_000, () => {
    see("its note", noted);
    see("its window", () => mainPids(app).some((pid) => windows().includes(` ${pid} layer 0 `)));
    return mainPids(copy).length === 0;
  });
  const sign = Date.now() - start;
  see("its note", noted);
  see("its window", () => mainPids(app).some((pid) => windows().includes(` ${pid} layer 0 `)));
  const [note, window] = [pages.get("its note"), pages.get("its window")];
  say(
    `  sign: the app runs at ${ms} ms, its window is there at ${window ?? "NEVER"}, its note at ${note ?? "NEVER"}, the sign is gone at ${sign}`,
  );
  const beside = mainPids(copy).length > 0;
  // An installer that comes back does so within seconds.
  const [first, opened] = [mainPids(app).join(), Date.now()];
  const lost = await within(30_000, () => mainPids(app).join() !== first);
  const after = Date.now() - opened;
  screen("previous-opened");
  const now = there(app);
  const runs = first !== "" && !lost;
  end(app);
  await within(15_000, () => mainPids(app).length === 0);
  const kept = await settings(app);
  return {
    seen: `opened the previous version: the app ${back ? `runs after ${ms} ms` : "does not run"}, its window was there after ${window ?? "?"} ms and its note after ${note ?? "?"} ms, the sign went after ${sign} ms | ${now} | its page loaded, ${kept}`,
    wrong: [
      !back && "the app did not come back",
      !runs && `it did not keep running (gone ${after} ms after the sign)`,
      beside && "both run",
      note !== undefined && sign > note + 5_000 && `the sign stood ${sign - note} ms longer than the app's page needed`,
      note === undefined && sign > ms + SIGN_MS + 5_000 && "the sign stood longer than its minute",
      !macBundles.whole(app) && "the app is not whole",
      kept !== "settings kept" && kept,
    ],
  };
}

const HOME = join(temporary, "keeper");
await scenario(
  "without the cure: the installer stopped while the app is away",
  () => fresh(without, HOME),
  async (app) => {
    const hit = await stopHalfWay(app, () => void fresh(without, HOME), 15);
    const nothing = !existsSync(app) && !existsSync(previousOf(app));
    return {
      seen: `${hit} | in the folder: ${readdirSync(HOME).join(", ") || "nothing"}`,
      wrong: [!nothing && "something was left"],
    };
  },
);
await scenario(
  "the installer stopped while the app is away, then the previous version opened",
  () => fresh(withCure, HOME),
  async (app) => {
    const hit = await stopHalfWay(app, () => void fresh(withCure, HOME), 15);
    const { seen, wrong } = await startPrevious(app);
    return { seen: `${hit} | ${seen}`, wrong };
  },
);
await scenario(
  "Restart to update",
  () => fresh(withCure, HOME),
  async (app) => {
    const opened = await waiting(app);
    const before = mainPids(app);
    await press(opened.page);
    const updated = await within(120_000, () => versionOf(app) === NEXT);
    const back = await within(60_000, () => mainPids(app).some((pid) => !before.includes(pid)));
    const removed = await within(60_000, () => !existsSync(previousOf(app)));
    const now = there(app);
    end(app);
    await within(15_000, () => mainPids(app).length === 0);
    const kept = await settings(app);
    return {
      seen: `${opened.lines(KEPT).join(" / ") || "nothing printed about a copy"} | ${now} | ${kept}`,
      wrong: [
        !updated && "not installed",
        !back && "the app did not come back",
        !removed && "the previous version is still there",
        !opened.printed(/kept the running version in/) && "no version was kept",
        kept !== "settings kept" && kept,
      ],
    };
  },
);
await scenario(
  "an update installed at quit, and which app macOS takes until the next start",
  () => fresh(withCure, HOME),
  async (app) => {
    const opened = await waiting(app);
    await opened.quit();
    const updated = await within(90_000, () => versionOf(app) === NEXT && !waits());
    const kept = versionOf(previousOf(app));
    await sleep(5_000);
    const runsNow = (): string =>
      [mainPids(app).length > 0 && "the app", mainPids(previousOf(app)).length > 0 && "the previous version"]
        .filter(Boolean)
        .join(" and ") || `neither (${text("pgrep", "-fl", "Contents/MacOS/Doriterm") || "no Doriterm at all"})`;
    const asked: string[] = [];
    // The previous version itself last: the first of them that opens the app also removes it.
    for (const what of [
      ["-g", `doriface:`],
      ["-g", "-b", ID],
      ["-g", previousOf(app)],
    ]) {
      if (!existsSync(previousOf(app))) macBundles.copy(withCure, previousOf(app));
      spawnSync("open", what);
      // oxlint-disable-next-line no-await-in-loop -- one Mac, one question after the other
      const opens = await within(40_000, () => mainPids(app).length > 0);
      // oxlint-disable-next-line no-await-in-loop -- as above
      const gone = await within(30_000, () => !existsSync(previousOf(app)) && mainPids(previousOf(app)).length === 0);
      asked.push(
        `open ${what
          .slice(1)
          .join(" ")
          .replace(app.replace(/\.app$/, ""), "Doriterm")}: ${runsNow()} runs${gone ? ", previous removed" : ""}`,
      );
      if (!opens || !gone) asked.push("WRONG");
      kill(mainPids(app));
      // oxlint-disable-next-line no-await-in-loop -- as above
      await within(15_000, () => mainPids(app).length === 0);
    }
    return {
      seen: `after the quit: app ${versionOf(app)}, previous ${kept} | ${asked.join(" | ")}`,
      wrong: [
        !updated && "not installed",
        kept !== OLD && "no version was kept",
        asked.includes("WRONG") && "not every way led to the app",
      ],
    };
  },
);
await scenario(
  "the previous version opened while the app runs",
  () => fresh(withCure, HOME),
  async (app) => {
    await openApp(exe(app));
    const before = mainPids(app);
    macBundles.copy(withCure, previousOf(app));
    spawnSync("open", [previousOf(app)]);
    const started = await within(15_000, () => mainPids(previousOf(app)).length > 0);
    const ended = await within(30_000, () => mainPids(previousOf(app)).length === 0);
    const same = mainPids(app).join() === before.join();
    return {
      seen: `the previous version ${started ? "started" : "was not seen"} and ${ended ? "ended" : "still runs"}; the app ${same ? "runs on" : "changed"}`,
      wrong: [!started && "MISSED: it was not seen", !ended && "both run", !same && "the app did not run on"],
    };
  },
);

const other = disk("ProofOther", 4_000);
const [program, installer] = [exe, (app: string) => join(app, ...SHIPIT_PROGRAM)].map(
  (path) => () => existsSync(path(join(other, "Doriterm.app"))),
) as [() => boolean, () => boolean];
const away = (): boolean => !existsSync(join(other, "Doriterm.app"));
// Across disks the installer removes the old app file by file, and copies the new one in the same way.
for (const [moment, moments] of [
  ["Doriterm's program is gone, its own is not", [() => !program() && installer()]],
  ["its own program is gone", [() => !installer()]],
  ["the old app is gone", [away]],
  ["the new app has begun to appear", [away, () => !away() && !installer()]],
  ["its own program is back", [away, () => installer()]],
] as const)
  for (const round of ROUNDS)
    // oxlint-disable-next-line no-await-in-loop -- one Mac, one moment after the other
    await scenario(
      `on another disk: the installer stopped when ${moment}, round ${round}`,
      () => fresh(withCure, other),
      async (app) => {
        const paused = await pauseInstaller(app, moments);
        if (paused === undefined) return { seen: `NEVER SEEN: this moment did not come; ${there(app)}`, wrong: [] };
        const watched = await endAndWatch(app, paused, 30_000);
        if (versionOf(app) === NEXT && macBundles.whole(app) && installers().length === 0)
          return { seen: `REPAIRED BY THE MAC | ${watched}`, wrong: [] };
        const { seen, wrong } = await startPrevious(app);
        return { seen: `STAYS BROKEN | ${watched} | ${seen}`, wrong };
      },
    );
// What the stopped installation leaves behind must not reach the next one: its installer starts while the app runs.
for (const round of ROUNDS)
  // oxlint-disable-next-line no-await-in-loop -- one Mac, one round after the other
  await scenario(
    `on another disk: the next update after the previous version was opened, round ${round}`,
    () => fresh(withCure, other),
    async (app) => {
      let paused: readonly number[] | undefined;
      let tries = 0;
      while (paused === undefined && tries < 3) {
        if (tries++ > 0) {
          end(app);
          fresh(withCure, other);
        }
        // oxlint-disable-next-line no-await-in-loop -- one try after the other, on the same Mac
        paused = await pauseInstaller(app, [away]);
        say(
          `  try ${tries} of 3 to stop the installer while the app is away: ${paused === undefined ? `missed; ${there(app)}` : "hit"}`,
        );
      }
      if (paused === undefined)
        return { seen: `NEVER SEEN in ${tries} tries; ${there(app)}`, wrong: ["nothing was tried"] };
      const watched = `hit on try ${tries}, ${await endAndWatch(app, paused, 5_000)}`;
      const before = await startPrevious(app);
      const left = remembered();
      say(`  after the previous version the installer remembers: ${left}`);
      const offered = await waiting(app);
      const first = mainPids(app).join();
      const lost = await within(20_000, () => mainPids(app).join() !== first);
      if (lost)
        return {
          seen: `${watched} | ${before.seen} | the next update was fetched: ${there(app)}`,
          wrong: [...before.wrong, "the app that ran was ended"],
        };
      await press(offered.page);
      const updated = await within(120_000, () => versionOf(app) === NEXT && macBundles.whole(app));
      const removed = await within(90_000, () => updated && !existsSync(previousOf(app)));
      const log = readFileSync(join(SHIPIT, "ShipIt_stderr.log"), "utf8");
      const began = log.match(/Beginning installation|Resuming installation attempt \d+/g)?.at(-1) ?? "no word of it";
      return {
        seen: `${watched} | ${before.seen} | left with the installer: ${left} | the next update: ${there(app)}, "${began}"`,
        wrong: [
          ...before.wrong,
          left !== "nothing" && "the installer still remembers something",
          began !== "Beginning installation" && "the next installation was not a first try",
          !updated && "the next update was not installed",
          !removed && "the previous version is still there",
        ],
      };
    },
  );
for (const round of ROUNDS)
  // oxlint-disable-next-line no-await-in-loop -- one Mac, one round after the other
  await scenario(
    `on another disk: Restart to update, round ${round}`,
    () => fresh(withCure, other),
    async (app) => {
      const opened = await waiting(app);
      await press(opened.page);
      const updated = await within(120_000, () => versionOf(app) === NEXT);
      const removed = await within(90_000, () => updated && !existsSync(previousOf(app)));
      return {
        seen: `${opened.lines(KEPT).join(" / ")} | ${there(app)}`,
        wrong: [!updated && "not installed", !removed && "the previous version is still there"],
      };
    },
  );
spawnSync("hdiutil", ["detach", "-force", other]);

const size = Math.round(macBundles.size(withCure) / 1024 ** 2);
const small = disk("ProofSmall", size + 180);
await scenario(
  "too little space for a second version",
  () => fresh(withCure, small),
  async (app) => {
    const opened = await openOffering(exe(app), feed);
    const before = mainPids(app);
    await press(opened.page);
    const said = await told(opened.page);
    await shoot(opened.page, "too-little-space");
    const runs = mainPids(app).join() === before.join();
    return {
      seen: `${size} MB app, ${Math.round(macBundles.free(small) / 1024 ** 2)} MB free | said: ${said ?? "nothing"} | ${there(app)}`,
      wrong: [
        said === null && "nothing was said",
        said !== null && !/needs \d+ MB free/.test(said) && "not the reason",
        !runs && "the app did not run on",
        existsSync(previousOf(app)) && "a copy was left",
      ],
    };
  },
);
spawnSync("hdiutil", ["detach", "-force", small]);

/** Only written down: a logout as macOS asks for it, and the limit named in the pull request. */
for (const [name, act] of [
  [
    "asked to quit by the system, as at logout",
    (app: string) => void spawnSync("osascript", ["-e", `tell application "${app}" to quit`], { timeout: 20_000 }),
  ],
  ["forced to quit with an update waiting", (app: string) => kill(mainPids(app))],
] as const) {
  if (!only.test(name)) continue;
  const app = fresh(withCure, HOME);
  try {
    // oxlint-disable-next-line no-await-in-loop -- one Mac, one case after the other
    await waiting(app);
    act(app);
    // oxlint-disable-next-line no-await-in-loop -- as above
    const ended = await within(30_000, () => mainPids(app).length === 0);
    // oxlint-disable-next-line no-await-in-loop -- as above
    await within(60_000, () => versionOf(app) === NEXT);
    record(name, `the app ${ended ? "ended" : "still runs"} | ${there(app)}`);
  } catch (error) {
    record(name, `nothing learned: ${String(error).slice(0, 300)}`);
  }
  end(app);
  // oxlint-disable-next-line no-await-in-loop -- as above
  await sleep(2_000);
}
const step = (run: () => unknown): string => {
  const begun = performance.now();
  run();
  return `${Math.round(performance.now() - begun)} ms`;
};
/** Where the time goes between opening the previous version and the page of the app it puts back; the app is gone. */
async function timeSteps(folder: string): Promise<string> {
  const app = fresh(withCure ?? "", folder);
  const copy = previousOf(app);
  const out = join(temporary, "previous.txt");
  rmSync(out, { force: true });
  const copied = step(() => macBundles.copy(app, copy));
  macBundles.remove(app);
  const printed = (what: string): boolean => existsSync(out) && readFileSync(out, "utf8").includes(what);
  const start = performance.now();
  const seen: string[] = [];
  const asked = spawnSync("open", ["--stdout", out, "--stderr", out, copy], { encoding: "utf8" });
  seen.push(`open answered ${asked.status === 0 ? "" : asked.stderr}at ${Math.round(performance.now() - start)}`);
  for (const [what, holds] of [
    ["its process is there", () => mainPids(copy).length > 0 || printed("previous version")],
    ["our first line", () => printed("previous version: opens")],
    ["the app is put back", () => printed("previous version: put")],
    ["the app's process is there", () => mainPids(app).length > 0],
    ["its page has loaded", () => mainPids(app).length > 0 && !existsSync(copy)],
  ] as const) {
    // oxlint-disable-next-line no-await-in-loop -- one step after the other
    const came = await within(180_000, holds);
    seen.push(`${what} ${came ? `at ${Math.round(performance.now() - start)}` : "NOT IN 180 s"}`);
  }
  const line = existsSync(out)
    ? (/previous version: put .* in (\d+) ms/.exec(readFileSync(out, "utf8"))?.[1] ?? "?")
    : "?";
  end(app);
  await within(15_000, () => mainPids(app).length === 0);
  const checks = [1, 2].map(() => step(() => macBundles.whole(app))).join(", ");
  const open = performance.now();
  spawnSync("open", [app]);
  const again = await within(120_000, () => mainPids(app).length > 0);
  const second = `${again ? Math.round(performance.now() - open) : "over 120000"} ms`;
  end(app);
  await within(15_000, () => mainPids(app).length === 0);
  return `the copy at quit ${copied} | after opening, in ms: ${seen.join(", ")} | putting back took ${line} ms | checking the app twice: ${checks} | opening it once more: ${second}`;
}
if (only.test("how long the previous version takes")) {
  const second = disk("ProofTimes", 4_000);
  for (const [name, folder] of [
    ["first disk", HOME],
    ["another disk", second],
    ["first disk, again", HOME],
    ["another disk, again", second],
  ] as const) {
    // oxlint-disable-next-line no-await-in-loop -- one Mac, one measurement after the other
    const steps = await timeSteps(folder).catch((error: unknown) => String(error));
    record(`how long the previous version takes, ${name}`, steps);
    const ask =
      '(process == "syspolicyd" OR process == "XprotectService" OR process == "amfid") AND eventMessage CONTAINS "Doriterm"';
    const heard = text("log", "show", "--last", "4m", "--style", "compact", "--predicate", ask).split("\n");
    say(`  macOS' own checks named Doriterm in ${heard.length - 1} lines; the first and last:`);
    for (const line of [...heard.slice(1, 9), "...", ...heard.slice(-8)]) say(`  check: ${line.slice(0, 230)}`);
  }
  spawnSync("hdiutil", ["detach", "-force", second]);
}
execFileSync("launchctl", ["unsetenv", "DORITERM_UPDATES"]);
feed.close();
finish();
