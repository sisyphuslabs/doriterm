import { afterEach, expect, test } from "bun:test";
import { AppImageUpdater } from "electron-updater/out/AppImageUpdater";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AppImageKeeper } from "../src/main/appimage-keeper.ts";
import { UpdateWatch } from "../src/main/updater.ts";

// electron-updater's own AppImageUpdater replaces real files here (#5055); only its network is left out.
const roots: string[] = [];
const appImage = process.env["APPIMAGE"];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  if (appImage === undefined) delete process.env["APPIMAGE"];
  else process.env["APPIMAGE"] = appImage;
});

test.skipIf(process.platform === "win32")(
  "an update that breaks off while it replaces the app leaves the app",
  async () => {
    const root = mkdtempSync(join(tmpdir(), "appimage-failure-"));
    roots.push(root);
    const [apps, cache] = [join(root, "apps"), join(root, "cache")];
    const name = "Doriterm-9.0.2-x86_64.AppImage";
    const [installed, downloaded] = [join(apps, "Doriterm-9.0.1-x86_64.AppImage"), join(cache, name)];
    // Something else has the new file's name in the app's folder, so the move into it fails, for root as well.
    mkdirSync(join(apps, name, name), { recursive: true });
    mkdirSync(cache);
    writeFileSync(installed, "the installed version", { mode: 0o755 });
    writeFileSync(downloaded, "the new version", { mode: 0o755 });
    process.env["APPIMAGE"] = installed;

    const updater = new AppImageUpdater(null, {
      version: "9.0.1",
      name: "Doriterm",
      isPackaged: true,
      appUpdateConfigPath: join(root, "app-update.yml"),
      userDataPath: root,
      baseCachePath: cache,
      whenReady: () => Promise.resolve(),
      relaunch: () => undefined,
      quit: () => undefined,
      onQuit: () => undefined,
    });
    updater.logger = null;
    updater.checkForUpdates = () => Promise.resolve(null);
    updater.downloadUpdate = () => Promise.resolve([downloaded]);
    Object.assign(updater, {
      downloadedUpdateHelper: {
        file: downloaded,
        downloadedFileInfo: { isAdminRightsRequired: false },
        packageFile: null,
      },
    });
    const ready = Promise.withResolvers<void>();
    const watch = new UpdateWatch(updater, {
      currentVersion: "9.0.1",
      channel: "stable",
      onReady: () => ready.resolve(),
      onStatus: () => undefined,
      log: () => undefined,
      timer: () => () => undefined,
      verify: () => Promise.resolve(),
      keeper: new AppImageKeeper({ appImage: installed, record: join(root, "record.json"), log: () => undefined }),
    });
    watch.start();
    updater.emit("update-available", { version: "9.0.2" } as never);
    updater.emit("update-downloaded", { version: "9.0.2", downloadedFile: downloaded } as never);
    await ready.promise;
    watch.install();

    expect(statSync(installed, { throwIfNoEntry: false })?.isFile() ?? "the app is gone").toBe(true);
    expect(readFileSync(installed, "utf8")).toBe("the installed version");
  },
);
