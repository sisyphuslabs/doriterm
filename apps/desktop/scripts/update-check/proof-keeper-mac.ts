#!/usr/bin/env bun
/**
 * An update of the real app that is stopped at its worst moment, and Doriterm started afterwards (#5076):
 * proof-keeper-mac.ts <old app without the cure> <old app with it> <new zip>. All are signed with one certificate made
 * on this computer.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from "node:fs";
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
import { openApp, say } from "./terminal.ts";

const [without, withCure, zip] = process.argv.slice(2);
if (without === undefined || withCure === undefined || zip === undefined) throw new Error("two apps and a zip");
const cacheName =
  /updaterCacheDirName: ['"]?([^'"\s]+)/.exec(
    readFileSync(join(withCure, "Contents", "Resources", "app-update.yml"), "utf8"),
  )?.[1] ?? "";
if (cacheName === "") throw new Error("app-update.yml names no cache folder");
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
function end(app: string): void {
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
  ])
    rmSync(path, { recursive: true, force: true });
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
  let used = "";
  await proofCase(name, async () => {
    used = app();
    const { seen, wrong } = await run(used);
    return { seen, wrong: [...wrong, passwordWindow() && "a password window stands on the screen"] };
  });
  screen(`${name.replaceAll(/[^a-z]+/gi, "-")}-end`);
  if (used !== "") end(used);
  await within(15_000, () => used === "" || mainPids(used).length === 0);
}
/** The old version, with a setting of the person, once Squirrel has the update and its installer waits. */
async function waiting(app: string): Promise<Opened> {
  const opened = await openOffering(exe(app), feed);
  await opened.page.evaluate((mark) => localStorage.setItem(mark, "kept"), MARK);
  await need("Squirrel's fetch", 90_000, () => opened.printed(TAKEN) && pids("ShipIt").length > 0);
  // localStorage reaches the disk a moment later.
  await sleep(2_000);
  return opened;
}
/** Quits, and ends Squirrel's installer in the moment the app is away; what was there then. */
async function stopHalfWay(app: string, again: () => void, tries: number): Promise<string> {
  for (let attempt = 1; attempt <= tries; attempt++) {
    if (attempt > 1) again();
    // oxlint-disable-next-line no-await-in-loop -- one try after the other, on the same Mac
    const opened = await waiting(app);
    const installer = pids("ShipIt");
    // oxlint-disable-next-line no-await-in-loop -- as above
    await opened.quit();
    const deadline = Date.now() + 90_000;
    while (existsSync(exe(app)) && Date.now() < deadline);
    kill(installer);
    const hit = !existsSync(exe(app));
    // What the system does by itself afterwards counts too.
    // oxlint-disable-next-line no-await-in-loop -- as above
    await sleep(12_000);
    const now = there(app);
    say(`try ${attempt}: ${hit ? "hit" : "missed"}, after 12 s ${now}; ${opened.lines(KEPT).join(" / ")}`);
    if (hit && versionOf(app) !== NEXT && !macBundles.whole(app)) return `try ${attempt}, after 12 s: ${now}`;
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
/** What a person does when Doriterm is gone: opens "Doriterm (previous)". */
async function startPrevious(app: string): Promise<Seen> {
  const copy = previousOf(app);
  if (!existsSync(copy)) return { seen: "there is no previous version to open", wrong: ["nothing to start"] };
  const start = Date.now();
  spawnSync("open", [copy]);
  const back = await within(90_000, () => mainPids(app).length > 0);
  const ms = Date.now() - start;
  await within(15_000, () => mainPids(copy).length === 0);
  const beside = mainPids(copy).length > 0;
  await sleep(6_000);
  screen("previous-opened");
  const [now, runs] = [there(app), mainPids(app).length > 0];
  end(app);
  await within(15_000, () => mainPids(app).length === 0);
  const kept = await settings(app);
  return {
    seen: `opened the previous version: the app ${back ? `runs after ${ms} ms` : "does not run"} | ${now} | its page loaded, ${kept}`,
    wrong: [
      !back && "the app did not come back",
      !runs && "it did not keep running",
      beside && "both run",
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
    const hit = await stopHalfWay(app, () => void fresh(without, HOME), 6);
    const nothing = !existsSync(exe(app)) && !existsSync(previousOf(app));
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
    const hit = await stopHalfWay(app, () => void fresh(withCure, HOME), 6);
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
await scenario(
  "on another disk: the installer stopped while it copies, then the previous version opened",
  () => fresh(withCure, other),
  async (app) => {
    const hit = await stopHalfWay(app, () => void fresh(withCure, other), 4);
    const { seen, wrong } = await startPrevious(app);
    return { seen: `${hit} | ${seen}`, wrong };
  },
);
await scenario(
  "on another disk: Restart to update",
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
execFileSync("launchctl", ["unsetenv", "DORITERM_UPDATES"]);
feed.close();
finish();
