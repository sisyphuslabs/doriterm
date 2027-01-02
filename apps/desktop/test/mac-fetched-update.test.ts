import { expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import { MacUpdater } from "electron-updater/out/MacUpdater";
import { forgetFetched } from "../src/main/mac-fetched-update.ts";

// electron-updater's own quitAndInstall runs here. Its constructor asks Electron for Squirrel.Mac, which a test has none
// of, so the parts that method reads are given instead.
test("Restart to update waits until Squirrel.Mac has fetched the newer release, and does not install the one before (#5747)", () => {
  let quits = 0;
  const squirrel = Object.assign(new EventEmitter(), {
    quitAndInstall: () => {
      quits += 1;
    },
  });
  const updater = Object.create(MacUpdater.prototype) as MacUpdater;
  Object.assign(updater, {
    nativeUpdater: squirrel,
    autoRunAppAfterInstall: true,
    autoInstallOnAppQuit: true,
    squirrelDownloadedUpdate: true,
  });
  forgetFetched(updater);
  updater.quitAndInstall();
  expect(quits).toBe(0);
  squirrel.emit("update-downloaded");
  expect(quits).toBe(1);
});
