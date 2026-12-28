import { afterEach, describe, expect, test } from "bun:test";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { MacAppKeeper, updateWaits } from "../src/main/mac-app-keeper.ts";
import {
  type BundleFiles,
  bundleOf,
  bundleValue,
  isWhole,
  originalOf,
  partOf,
  previousOf,
} from "../src/main/mac-bundles.ts";
import { openOriginal, untilShown } from "../src/main/mac-previous-app.ts";
import { StartedVersions } from "../src/main/mac-started-versions.ts";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const BUNDLE_ID = "dev.omo.doriface";
const versionOf = (app: string): string | undefined => bundleValue(app, "CFBundleShortVersionString");
function install(app: string, version: string, whole = true): void {
  rmSync(app, { recursive: true, force: true });
  mkdirSync(join(app, "Contents", "MacOS"), { recursive: true });
  writeFileSync(
    join(app, "Contents", "Info.plist"),
    `<dict>\n<key>CFBundleIdentifier</key>\n<string>${BUNDLE_ID}</string>\n<key>CFBundleShortVersionString</key>\n\t<string>${version}</string></dict>`,
  );
  if (whole) writeFileSync(join(app, "Contents", "MacOS", "Doriterm"), version);
}

/** A Mac with Doriterm in Applications, and Squirrel's own folder in Caches. */
function mac(version = "1.0.0", free = 1e12) {
  const root = mkdtempSync(join(tmpdir(), "mac-keeper-"));
  roots.push(root);
  const [applications, caches] = [join(root, "Applications"), join(root, "Caches")];
  const app = join(applications, "Doriterm.app");
  install(app, version);
  const copies: string[] = [];
  const logged: string[] = [];
  const disk = { free, writable: true, breaks: false };
  const files: BundleFiles = {
    copy: (from, to) => {
      copies.push(versionOf(from) ?? "none");
      if (disk.breaks) {
        mkdirSync(to);
        throw new Error("the copy broke");
      }
      cpSync(from, to, { recursive: true });
    },
    rename: renameSync,
    remove: (path) => rmSync(path, { recursive: true, force: true }),
    exists: existsSync,
    whole: (path) => existsSync(join(path, "Contents", "MacOS", "Doriterm")),
    writable: () => disk.writable,
    size: () => 500 * 1024 ** 2,
    free: () => disk.free,
  };
  const waiting = join(caches, `${BUNDLE_ID}.ShipIt`, "update.abc", "Doriterm.app");
  const versions = new StartedVersions(join(root, "started-versions.json"));
  return {
    app,
    copy: previousOf(app),
    files,
    disk,
    copies,
    logged,
    versions,
    applications: () => readdirSync(applications).toSorted(),
    /** One start of the app that is in Applications. */
    run: () =>
      new MacAppKeeper({ app, updateWaits: () => updateWaits(caches, BUNDLE_ID), log: (l) => logged.push(l), files }),
    squirrelHas: (next: string) => {
      install(waiting, next);
      writeFileSync(
        join(caches, `${BUNDLE_ID}.ShipIt`, "ShipItState.plist"),
        JSON.stringify({ updateBundleURL: pathToFileURL(waiting).href }),
      );
    },
    forgetsIt: () => rmSync(waiting, { recursive: true }),
    /** Squirrel's installer: the installed app away, the new one in, the unpacked update deleted. */
    shipIt: (stopHalfWay = false) => {
      rmSync(app, { recursive: true });
      if (stopHalfWay) return;
      renameSync(waiting, app);
    },
    startCopy: (more: Partial<Parameters<typeof openOriginal>[0]> = {}) => {
      const opened: string[] = [];
      const trashed: string[] = [];
      let clock = 0;
      const done = openOriginal({
        copy: previousOf(app),
        original: app,
        log: (l) => logged.push(l),
        versions,
        open: async (path) => opened.push(versionOf(path) ?? "none") > 0,
        installing: async () => false,
        running: async () => false,
        goBack: async () => {
          throw new Error("nobody is to be asked");
        },
        stays: async () => undefined,
        dismissInstaller: async () => undefined,
        trash: async (path) => {
          trashed.push(path);
          rmSync(path, { recursive: true });
        },
        files,
        sleep: async (ms) => void (clock += ms),
        now: () => clock,
        ...more,
      });
      return { done, opened, trashed };
    },
  };
}

test("the kept version is named after the app, beside it", () => {
  const app = "/Applications/Doriterm.app";
  expect(bundleOf(`${app}/Contents/MacOS/Doriterm`)).toBe(app);
  expect(previousOf(app)).toBe("/Applications/Doriterm (previous).app");
  expect(partOf(app)).toBe("/Applications/.Doriterm.part");
  expect([originalOf(previousOf(app)), originalOf(app)]).toEqual([app, undefined]);
});

describe("the version that runs is kept through its update (#5076)", () => {
  test("a quit with an update waiting leaves a copy, and the new version removes it once it has shown its page", () => {
    const pc = mac();
    const old = pc.run();
    old.started();
    old.fits();
    pc.squirrelHas("1.1.0");
    expect(pc.applications()).toEqual(["Doriterm.app"]);
    old.leaving();
    expect([versionOf(pc.copy), pc.applications()]).toEqual(["1.0.0", ["Doriterm (previous).app", "Doriterm.app"]]);
    pc.shipIt();
    const next = pc.run();
    expect([versionOf(pc.app), versionOf(pc.copy)]).toEqual(["1.1.0", "1.0.0"]);
    next.started();
    expect(pc.applications()).toEqual(["Doriterm.app"]);
  });

  test("a quit without an update makes no copy", () => {
    const pc = mac();
    pc.run().leaving();
    expect(pc.copies).toEqual([]);
  });

  test("Restart to update and the quit it causes make one copy, not two", () => {
    const pc = mac();
    const old = pc.run();
    old.keep();
    pc.squirrelHas("1.1.0");
    old.leaving();
    expect(pc.copies).toEqual(["1.0.0"]);
  });

  test("an update refused after the copy was made leaves none behind, and the next try makes one again", () => {
    const pc = mac();
    const old = pc.run();
    old.started();
    old.keep();
    old.restore();
    expect(pc.applications()).toEqual(["Doriterm.app"]);
    old.keep();
    expect(versionOf(pc.copy)).toBe("1.0.0");
  });

  test("a refused update leaves the copy when an update before it still waits", () => {
    const pc = mac();
    pc.squirrelHas("1.1.0");
    const old = pc.run();
    old.keep();
    old.restore();
    expect(versionOf(pc.copy)).toBe("1.0.0");
  });

  test("a version that has not shown its page does not replace the one kept before it", () => {
    const pc = mac();
    pc.run().keep();
    install(pc.app, "1.1.0");
    pc.squirrelHas("1.2.0");
    const silent = pc.run();
    silent.leaving();
    silent.restore();
    expect(versionOf(pc.copy)).toBe("1.0.0");
  });

  test("an update that waits as the page shows, and is refused then, leaves no older version behind", () => {
    const pc = mac();
    pc.run().keep();
    install(pc.app, "1.1.0");
    pc.squirrelHas("1.2.0");
    const now = pc.run();
    now.started();
    expect(versionOf(pc.copy)).toBe("1.0.0");
    pc.forgetsIt();
    now.restore();
    expect(pc.applications()).toEqual(["Doriterm.app"]);
  });

  test("half an app in this one's place is never kept, and does not replace the copy that is there", () => {
    const pc = mac();
    const old = pc.run();
    old.started();
    pc.squirrelHas("1.1.0");
    old.leaving();
    rmSync(join(pc.app, "Contents", "Info.plist"));
    old.leaving();
    expect([versionOf(pc.copy), pc.copies]).toEqual(["1.0.0", ["1.0.0"]]);
    rmSync(pc.copy, { recursive: true });
    old.leaving();
    expect(pc.applications()).toEqual(["Doriterm.app"]);
    expect(pc.logged.at(-1)).toContain("is being replaced");
  });

  test("the copy stays while another version lies in the place of the one that runs", () => {
    const pc = mac();
    const old = pc.run();
    old.keep();
    install(pc.app, "1.1.0");
    old.started();
    old.restore();
    expect(versionOf(pc.copy)).toBe("1.0.0");
  });

  test("two updates in a row each keep their own version", () => {
    const pc = mac();
    for (const [from, to] of [
      ["1.0.0", "1.1.0"],
      ["1.1.0", "1.2.0"],
    ] as const) {
      const now = pc.run();
      now.started();
      pc.squirrelHas(to);
      now.leaving();
      expect(versionOf(pc.copy)).toBe(from);
      pc.shipIt();
    }
    pc.run().started();
    expect([pc.applications(), versionOf(pc.app)]).toEqual([["Doriterm.app"], "1.2.0"]);
  });

  test("too little space is said before Squirrel gets the update, and leaves nothing", () => {
    const pc = mac("1.0.0", 499 * 1024 ** 2);
    expect(() => pc.run().fits()).toThrow(/^The update needs 500 MB free in .*Applications$/);
    expect(() => pc.run().keep()).toThrow("needs 500 MB");
    expect(pc.applications()).toEqual(["Doriterm.app"]);
  });

  test("a copy that breaks leaves nothing, and does not stop the app from ending", () => {
    const pc = mac();
    pc.squirrelHas("1.1.0");
    pc.disk.breaks = true;
    pc.run().leaving();
    expect(pc.applications()).toEqual(["Doriterm.app"]);
    expect(pc.logged.at(-1)).toContain("the copy broke");
  });

  test("a folder that may not be written to gets no copy, and the update goes on", () => {
    const pc = mac("1.0.0", 0);
    pc.disk.writable = false;
    pc.run().fits();
    pc.run().keep();
    expect(pc.copies).toEqual([]);
  });
});

describe("starting the kept version", () => {
  test("with the app gone, it puts it back and opens it, and stays itself until that has shown its page", async () => {
    const pc = mac();
    pc.squirrelHas("1.1.0");
    pc.run().leaving();
    pc.shipIt(true);
    const started = pc.startCopy();
    expect([await started.done, started.opened]).toEqual([true, ["1.0.0"]]);
    expect(pc.applications()).toEqual(["Doriterm (previous).app", "Doriterm.app"]);
  });

  test("with the new version there, it opens that one and changes nothing", async () => {
    const pc = mac();
    pc.run().keep();
    install(pc.app, "1.1.0");
    const started = pc.startCopy();
    expect([await started.done, started.opened, versionOf(pc.app)]).toEqual([true, ["1.1.0"], "1.1.0"]);
  });

  test("an app that Squirrel puts there in the same moment wins", async () => {
    const pc = mac();
    pc.run().keep();
    pc.shipIt(true);
    const started = pc.startCopy({
      files: { ...pc.files, rename: (from, to) => (install(pc.app, "1.1.0"), renameSync(from, to)) },
    });
    expect([await started.done, started.opened, versionOf(pc.app)]).toEqual([true, ["1.1.0"], "1.1.0"]);
    expect(pc.applications()).toEqual(["Doriterm (previous).app", "Doriterm.app"]);
  });

  test("an app that Squirrel's installer is still moving is waited for", async () => {
    const pc = mac();
    pc.run().keep();
    install(pc.app, "1.1.0", false);
    let looks = 0;
    const started = pc.startCopy({
      installing: async () => {
        if (++looks === 5) install(pc.app, "1.1.0");
        return true;
      },
    });
    expect([await started.done, started.opened, started.trashed]).toEqual([true, ["1.1.0"], []]);
  });

  test("an app that is gone while the installer works is not put back under its hands", async () => {
    const pc = mac();
    pc.run().keep();
    pc.shipIt(true);
    let looks = 0;
    const started = pc.startCopy({
      installing: async () => {
        expect(existsSync(pc.app)).toBe(false);
        if (++looks === 5) install(pc.app, "1.1.0");
        return true;
      },
    });
    expect([await started.done, started.opened]).toEqual([true, ["1.1.0"]]);
  });

  test("an installer that launchd would start again is off its list before the app is put back", async () => {
    const pc = mac();
    pc.run().keep();
    pc.shipIt(true);
    // On another disk an installer that comes back first removes the app that is there, though it runs (#5266).
    let listed = true;
    const started = pc.startCopy({
      dismissInstaller: async () => {
        expect(existsSync(pc.app)).toBe(false);
        listed = false;
      },
      open: async (path) => {
        if (listed) rmSync(path, { recursive: true });
        return existsSync(path);
      },
    });
    expect([await started.done, versionOf(pc.app)]).toEqual([true, "1.0.0"]);
  });

  test("an app that is there keeps its installer, which may have an update to install", async () => {
    const pc = mac();
    pc.run().keep();
    let dismissed = 0;
    const started = pc.startCopy({ dismissInstaller: async () => void dismissed++ });
    expect([await started.done, dismissed]).toEqual([true, 0]);
  });

  test("an app put back just as the time runs out is opened all the same", async () => {
    const pc = mac();
    pc.run().keep();
    pc.shipIt(true);
    let clock = 0;
    const started = pc.startCopy({
      now: () => clock,
      files: { ...pc.files, copy: (from, to) => (pc.files.copy(from, to), (clock += 120_000)) },
    });
    expect([await started.done, started.opened]).toEqual([true, ["1.0.0"]]);
  });

  test("half an app that nobody finishes goes to the Trash, and the kept version takes its place", async () => {
    const pc = mac();
    pc.run().keep();
    install(pc.app, "1.1.0", false);
    const started = pc.startCopy();
    expect([await started.done, started.trashed, started.opened]).toEqual([true, [pc.app], ["1.0.0"]]);
  });

  test("when no app can be put there, it says so in the end instead of trying for ever", async () => {
    const pc = mac();
    pc.run().keep();
    pc.shipIt(true);
    pc.disk.breaks = true;
    const started = pc.startCopy();
    expect([await started.done, started.opened]).toEqual([false, []]);
    expect(versionOf(pc.copy)).toBe("1.0.0");
  });
});

/** The new version is there, and the kept one has opened it once already. */
async function openedOnce() {
  const pc = mac();
  pc.run().keep();
  install(pc.app, "1.1.0");
  const first = pc.startCopy();
  expect([await first.done, first.opened]).toEqual([true, ["1.1.0"]]);
  return pc;
}

describe("a new version that does not start (#5125)", () => {
  test("the kept version, started again, asks once and takes its place; the new one is in the Trash", async () => {
    const pc = await openedOnce();
    const asked: string[] = [];
    let clock = 0;
    const again = pc.startCopy({
      now: () => clock,
      // A person may read the question for longer than the whole search takes.
      goBack: async (version) => (asked.push(version), (clock += 600_000), true),
    });
    expect([await again.done, asked, again.trashed, again.opened]).toEqual([true, ["1.1.0"], [pc.app], ["1.0.0"]]);
    expect(versionOf(pc.app)).toBe("1.0.0");
  });

  test("a person who says no gets the new version once more", async () => {
    const pc = await openedOnce();
    const again = pc.startCopy({ goBack: async () => false });
    expect([await again.done, again.trashed, again.opened]).toEqual([true, [], ["1.1.0"]]);
  });

  test("a new version that cannot be moved to the Trash is asked about once, and the reason is said", async () => {
    const pc = await openedOnce();
    const said: string[] = [];
    const again = pc.startCopy({
      goBack: async (version) => said.push(version) > 0,
      trash: () => Promise.reject(new Error("not permitted")),
      stays: async (why) => void said.push(why),
    });
    expect([await again.done, said, again.opened]).toEqual([false, ["1.1.0", "not permitted"], []]);
    expect([versionOf(pc.app), existsSync(previousOf(pc.app))]).toEqual(["1.1.0", true]);
  });

  test("nobody is asked while it runs, or while Squirrel's installer works", async () => {
    for (const more of [{ running: async () => true }, { installing: async () => true }]) {
      // oxlint-disable-next-line no-await-in-loop -- one Mac after the other
      const again = (await openedOnce()).startCopy(more);
      // oxlint-disable-next-line no-await-in-loop -- as above
      expect([await again.done, again.trashed, again.opened]).toEqual([true, [], ["1.1.0"]]);
    }
  });

  test("nobody is asked about a version that has shown its page once, or one the kept version has not opened yet", async () => {
    const shown = await openedOnce();
    shown.versions.shown("1.1.0");
    // Opened once more, and quit before its page was there.
    expect(await shown.startCopy().done).toBe(true);
    const again = shown.startCopy();
    expect([await again.done, again.trashed, again.opened]).toEqual([true, [], ["1.1.0"]]);
    const newer = await openedOnce();
    install(newer.app, "1.2.0");
    const first = newer.startCopy();
    expect([await first.done, first.opened]).toEqual([true, ["1.2.0"]]);
  });
});

/** What is there at each half second: whether the app has still to show its page, and whether it runs. */
const waited = async (looks: readonly (readonly [pending: boolean, runs: boolean])[]) => {
  let clock = 0;
  const at = () => looks[Math.min(clock / 500, looks.length - 1)] ?? [true, false];
  const end = await untilShown({
    versions: {
      get pending() {
        return at()[0];
      },
    },
    running: async () => at()[1],
    sleep: async (ms) => void (clock += ms),
    now: () => clock,
  });
  return [end, clock];
};

describe("the sign of the kept version stays until the app has shown its page", () => {
  test("the app says so once its page is there, also when it keeps this version for an update that waits", async () => {
    const pc = mac();
    pc.squirrelHas("1.1.0");
    pc.run().leaving();
    pc.shipIt(true);
    expect(await pc.startCopy().done).toBe(true);
    expect(pc.versions.pending).toBe(true);
    pc.run().started();
    pc.versions.shown("1.0.0");
    expect([existsSync(pc.copy), pc.versions.pending]).toEqual([true, false]);
    const looks = [true, true, true, false].map((pending, at) => [pending, at > 0] as const);
    expect(await waited(looks)).toEqual(["shown", 1500]);
  });

  test("an app that ends before that is not waited for, and one that never comes ends the wait after a minute", async () => {
    const ends = [true, true, false].map((_, at) => [true, at === 1] as const);
    expect(await waited(ends)).toEqual(["ended", 1000]);
    expect(await waited([[true, false]])).toEqual(["slow", 60_000]);
    expect(await waited([[true, true]])).toEqual(["slow", 60_000]);
  });
});

/** As codesign on macOS 15 answers: the files on stdout, the complaint on stderr. */
const seal = (...files: string[]) => ({
  status: 1,
  stdout: files.map((line) => `${line}\n`).join(""),
  stderr: "/Applications/Doriterm.app: a sealed resource is missing or invalid\n",
});

test("an app a person added a file to is still whole; one with a file changed or missing is not", () => {
  const added = "file added: /Applications/Doriterm.app/Contents/Resources/mine.txt";
  expect(isWhole(seal(added))).toBe(true);
  expect(isWhole(seal(added, "file modified: /Applications/Doriterm.app/Contents/Resources/app.asar"))).toBe(false);
  expect(isWhole(seal(added, "file missing: /Applications/Doriterm.app/Contents/Resources/app.asar"))).toBe(false);
  expect(isWhole({ status: 1, stdout: "", stderr: "Doriterm.app: code object is not signed at all\n" })).toBe(false);
  expect(isWhole({ status: 0, stdout: "", stderr: "Doriterm.app: valid on disk\n" })).toBe(true);
});

test("Squirrel's own record says whether an update waits; one we cannot read counts as waiting", () => {
  const pc = mac();
  const caches = join(pc.app, "..", "..", "Caches");
  expect(updateWaits(caches, BUNDLE_ID)).toBe(false);
  pc.squirrelHas("1.1.0");
  expect(updateWaits(caches, BUNDLE_ID)).toBe(true);
  rmSync(join(caches, `${BUNDLE_ID}.ShipIt`, "update.abc"), { recursive: true });
  expect(updateWaits(caches, BUNDLE_ID)).toBe(false);
  writeFileSync(join(caches, `${BUNDLE_ID}.ShipIt`, "ShipItState.plist"), "bplist00");
  expect(updateWaits(caches, BUNDLE_ID)).toBe(true);
});
