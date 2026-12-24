import { afterEach, expect, test } from "bun:test";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { AppImageKeeper, type KeeperFiles } from "../src/main/appimage-keeper.ts";

const OLD = "the old version";
const NEW = "the new version, whole";
const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) {
    chmodSync(join(root, "apps"), 0o755);
    rmSync(root, { recursive: true, force: true });
  }
});

interface Disk {
  /** The installed file's name; one without a version keeps it through an update. */
  readonly name?: string;
  readonly links?: boolean;
  /** Whether the download is on another disk than the app, so moving it copies it. */
  readonly otherDisk?: boolean;
  readonly free?: number;
}

/** An installed app with a finished download, as electron-updater leaves them; the `stopAt`th file step never happens. */
function computer({ name = "Doriterm-9.0.1-x86_64.AppImage", links = true, otherDisk = false, free = 1e9 }: Disk = {}) {
  const root = mkdtempSync(join(tmpdir(), "appimage-"));
  roots.push(root);
  const apps = join(root, "apps");
  mkdirSync(apps);
  mkdirSync(join(root, "cache"));
  const app = join(apps, name);
  const update = join(root, "cache", "Doriterm-9.0.2-x86_64.AppImage");
  writeFileSync(app, OLD, { mode: 0o755 });
  writeFileSync(update, NEW, { mode: 0o755 });
  let steps = 0;
  let stopAt = Number.POSITIVE_INFINITY;
  const step =
    <T extends readonly unknown[]>(run: (...args: T) => void) =>
    (...args: T): void => {
      steps += 1;
      if (steps >= stopAt) throw new Error("stopped");
      run(...args);
    };
  const files: KeeperFiles = {
    link: step((from: string, to: string) => {
      if (!links) throw new Error("EPERM: no hard links here");
      linkSync(from, to);
    }),
    copy: step((from: string, to: string) => copyFileSync(from, to)),
    rename: step((from: string, to: string) => renameSync(from, to)),
    remove: step((path: string) => rmSync(path, { force: true })),
    free: () => free,
    sameDisk: () => !otherDisk,
  };
  const start = (appImage: string) =>
    new AppImageKeeper({ appImage, record: join(root, "record.json"), log: () => undefined, files });
  return {
    app,
    apps,
    update,
    start,
    record: join(root, "record.json"),
    stopAt: (at: number) => void ([steps, stopAt] = [0, at]),
    steps: () => steps,
    /** electron-updater's doInstall: the deletion, then the move, which can break off half way. */
    install: (breaks = false) => {
      const target = /\d+\.\d+\.\d+/.test(basename(app)) ? join(apps, basename(update)) : app;
      step(() => unlinkSync(app))();
      if (breaks) {
        if (otherDisk) step(() => writeFileSync(target, NEW.slice(0, 5)))();
        throw new Error("mv failed");
      }
      if (otherDisk) step(() => writeFileSync(target, NEW.slice(0, 5)))();
      step(() => copyFileSync(update, target))();
      step(() => unlinkSync(update))();
      return target;
    },
    /** What the person sees: each file in the app's folder and which version it holds. */
    folder: () =>
      Object.fromEntries(
        readdirSync(apps)
          .toSorted()
          .map((file) => {
            const body = readFileSync(join(apps, file), "utf8");
            return [file, body === OLD ? "old" : body === NEW ? "new" : "broken"];
          }),
      ),
  };
}

const DISKS: readonly Disk[] = ["Doriterm-9.0.1-x86_64.AppImage", "Doriterm.AppImage"].flatMap((name) => [
  { name, links: true, otherDisk: true },
  { name, links: true, otherDisk: false },
  { name, links: false, otherDisk: true },
  { name, links: false, otherDisk: false },
]);

test("an update that goes well leaves only the new version, once that version has shown its page", () => {
  for (const disk of DISKS) {
    const pc = computer(disk);
    pc.start(pc.app).keep(pc.update);
    const installed = pc.install();
    const next = pc.start(installed);
    next.launched();
    expect(Object.values(pc.folder()).toSorted()).toEqual(["new", "old"]);
    next.started();
    expect({ disk, folder: pc.folder(), record: existsSync(pc.record) }).toEqual({
      disk,
      folder: { [basename(installed)]: "new" },
      record: false,
    });
  }
});

test("a move that fails puts the old version back under its own name, and the next try can install", () => {
  for (const disk of DISKS) {
    const pc = computer(disk);
    const keeper = pc.start(pc.app);
    keeper.keep(pc.update);
    expect(() => pc.install(true)).toThrow("mv failed");
    keeper.restore();
    expect({ disk, folder: pc.folder() }).toEqual({ disk, folder: { [basename(pc.app)]: "old" } });
    keeper.keep(pc.update);
    expect(readFileSync(pc.install(), "utf8")).toBe(NEW);
  }
});

test("stopped after any step, some whole version can be started, and starting it leaves a working app", () => {
  let stops = 0;
  for (const disk of DISKS) {
    for (let at = 1; ; at += 1) {
      const pc = computer(disk);
      pc.stopAt(at);
      let finished = false;
      try {
        pc.start(pc.app).keep(pc.update);
        pc.install();
        finished = true;
      } catch {
        stops += 1;
      }
      pc.stopAt(Number.POSITIVE_INFINITY);
      const whole = Object.entries(pc.folder()).filter(
        ([file, body]) => file.endsWith(".AppImage") && body !== "broken",
      );
      expect({ disk, at, startable: whole.length > 0 }).toEqual({ disk, at, startable: true });
      for (const [file] of whole) {
        // Each choice on a computer of its own, stopped at the same step.
        const same = computer(disk);
        same.stopAt(at);
        try {
          same.start(same.app).keep(same.update);
          same.install();
        } catch {
          // stopped, as above
        }
        same.stopAt(Number.POSITIVE_INFINITY);
        const chosen = same.start(join(same.apps, file));
        chosen.launched();
        chosen.started();
        expect({
          disk,
          at,
          file,
          runs: ["old", "new"].includes(same.folder()[basename(chosen.appImage)] ?? ""),
        }).toEqual({
          disk,
          at,
          file,
          runs: true,
        });
        // A second name started because the first was gone has taken that name back.
        if (file.includes(".previous.") && whole.length === 1)
          expect(basename(chosen.appImage)).toBe(basename(same.app));
      }
      if (finished) break;
    }
  }
  expect(stops).toBeGreaterThan(40);
});

test("the second name takes no space where there are hard links, and is one more file where there are none", () => {
  for (const links of [true, false]) {
    const pc = computer({ links });
    pc.start(pc.app).keep(pc.update);
    const second = Object.keys(pc.folder()).find((file) => file.includes(".previous.")) ?? "";
    expect({ links, sameFile: statSync(join(pc.apps, second)).ino === statSync(pc.app).ino }).toEqual({
      links,
      sameFile: links,
    });
  }
});

test("updates that fail one after another leave the one old version each time", () => {
  for (const disk of DISKS) {
    const pc = computer(disk);
    const keeper = pc.start(pc.app);
    for (let failed = 0; failed < 3; failed += 1) {
      keeper.keep(pc.update);
      expect(() => pc.install(true)).toThrow("mv failed");
      keeper.restore();
      expect({ disk, folder: pc.folder() }).toEqual({ disk, folder: { [basename(pc.app)]: "old" } });
    }
  }
});

test("a second name the person deleted is not missed: the new version starts, and its own update works", () => {
  const pc = computer({ name: "Doriterm.AppImage" });
  pc.start(pc.app).keep(pc.update);
  const installed = pc.install();
  rmSync(join(pc.apps, "Doriterm.previous.AppImage"));
  const next = pc.start(installed);
  next.launched();
  next.started();
  expect([pc.folder(), existsSync(pc.record)]).toEqual([{ "Doriterm.AppImage": "new" }, false]);
  writeFileSync(pc.update, NEW);
  next.keep(pc.update);
  pc.install();
  expect(Object.keys(pc.folder())).toEqual(["Doriterm.AppImage", "Doriterm.previous.AppImage"]);
});

test("an install that could not finish is refused before anything is deleted", () => {
  const refused = (pc: ReturnType<typeof computer>, reason: string) => {
    expect(() => pc.start(pc.app).keep(pc.update)).toThrow(reason);
    expect({ reason, folder: pc.folder(), record: existsSync(pc.record) }).toEqual({
      reason,
      folder: { [basename(pc.app)]: "old" },
      record: false,
    });
  };
  const cleaned = computer();
  rmSync(cleaned.update);
  refused(cleaned, "The downloaded update is not there any more.");
  const empty = computer();
  writeFileSync(empty.update, "");
  refused(empty, "The downloaded update is not there any more.");
  refused(computer({ otherDisk: true, free: NEW.length - 1 }), "The update needs 1 MB free");
  // Room for the new version, but not for a copy of the old one beside it.
  refused(computer({ otherDisk: true, links: false, free: NEW.length + 1 }), "The update needs 1 MB free");
  refused(computer({ links: false, free: OLD.length - 1 }), "The update needs 1 MB free");
});

test("a second copy of the app is refused once the first has updated the file, and takes nothing from it", () => {
  const pc = computer();
  const [first, second] = [pc.start(pc.app), pc.start(pc.app)];
  first.keep(pc.update);
  const installed = pc.install();
  expect(() => second.keep(pc.update)).toThrow("Another copy of Doriterm may have updated it");
  second.restore();
  expect(readFileSync(installed, "utf8")).toBe(NEW);
  // The first copy's new version, and the file it kept until now, are both still whole.
  expect(Object.values(pc.folder())).not.toContain("broken");
});

test("started by its second name while the new version is in place, it leaves both alone", () => {
  const pc = computer();
  pc.start(pc.app).keep(pc.update);
  pc.install();
  const before = pc.folder();
  const second = Object.keys(before).find((file) => file.includes(".previous."));
  const kept = pc.start(join(pc.apps, second ?? ""));
  kept.launched();
  kept.started();
  expect(pc.folder()).toEqual(before);
});
