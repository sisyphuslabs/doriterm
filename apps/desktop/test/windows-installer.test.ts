import { afterEach, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { holdQuitUntilStarted } from "../src/main/windows-installer.ts";

const require = createRequire(import.meta.url);
const { NsisUpdater } = require(join(dirname(require.resolve("electron-updater")), "NsisUpdater.js")) as {
  NsisUpdater: { prototype: { install(isSilent: boolean, isForceRunAfter: boolean): boolean } };
};

const quiet = (): undefined => undefined;
const dirs: string[] = [];
const resources = Object.getOwnPropertyDescriptor(process, "resourcesPath");
afterEach(() => {
  if (resources === undefined) Reflect.deleteProperty(process, "resourcesPath");
  else Object.defineProperty(process, "resourcesPath", resources);
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const program = (file: string, body: string): void => {
  writeFileSync(file, `#!/bin/sh\n${body}\n`);
  chmodSync(file, 0o755);
};

type Installer = "starts" | "may not run" | "gone";

/**
 * electron-updater's own Windows install, with programs of ours for the installer and for elevate.exe. The real one ends
 * with 1 when Windows did not start what it was given, for a person's No as well, and only the first letter of its words
 * arrives.
 */
function windowsInstall(installer: Installer, elevate = 0, admin = false) {
  const dir = mkdtempSync(join(tmpdir(), "windows-installer-"));
  dirs.push(dir);
  Object.defineProperty(process, "resourcesPath", { configurable: true, value: dir });
  const setup = join(dir, "setup.exe");
  const log = join(dir, "log");
  const steps: string[] = [];
  program(join(dir, "elevate.exe"), `echo "elevate $*" >> ${log}; printf T >&2; exit ${elevate}`);
  if (installer !== "gone") program(setup, `echo "setup $*" >> ${log}`);
  if (installer === "may not run") chmodSync(setup, 0o644);
  let tell: () => void = quiet;
  const step = (what: string): void => {
    steps.push(what);
    tell();
  };
  const app = { quit: () => step("quit") };
  const updater = Object.create(NsisUpdater.prototype) as typeof NsisUpdater.prototype;
  Object.assign(updater, {
    app,
    _logger: { info: quiet, warn: quiet, error: quiet },
    downloadedUpdateHelper: { file: setup, downloadedFileInfo: { isAdminRightsRequired: admin } },
    dispatchError: (error: Error) => step(`error event: ${error.message}`),
    quitAndInstallCalled: false,
  });
  // As electron-updater's quitAndInstall, which itself needs a running Electron.
  const quitAndInstall = (): void => {
    if (updater.install(false, true)) setImmediate(() => app.quit());
  };
  return {
    quitAndInstall,
    setup,
    steps,
    hold: () =>
      holdQuitUntilStarted(updater, {
        openPath: async () => "The system cannot find the file specified.",
        asking: () => step("asking"),
        failed: (message) => step(message),
      }),
    /** Presses Restart to update and waits for `count` steps in all. */
    press: (count: number) =>
      new Promise<void>((resolve) => {
        tell = () => {
          if (steps.length >= count) resolve();
        };
        quitAndInstall();
        tell();
      }),
    ran: (): string => (existsSync(log) ? readFileSync(log, "utf8") : ""),
  };
}
/** Everything electron-updater does by itself after a press has happened by then: its quit waits in an immediate. */
const quitWouldHaveCome = (): Promise<void> => new Promise((resolve) => setImmediate(() => setImmediate(resolve)));

// The programs are shell scripts; the packaged app was run on Windows for this (#5309).
const onUnix = test.skipIf(process.platform === "win32");

// Why the wrapper is there: when electron-updater no longer does this, it can go.
onUnix(
  "electron-updater alone quits though Windows did not start the installer, and ignores the next press",
  async () => {
    const pc = windowsInstall("may not run", 1);
    await pc.press(1);
    expect(pc.steps).toEqual(["quit"]);
    pc.quitAndInstall();
    await quitWouldHaveCome();
    expect(pc.steps).toEqual(["quit"]);
  },
);

onUnix("an installer that starts lets the app quit at once", async () => {
  const pc = windowsInstall("starts");
  pc.hold();
  pc.quitAndInstall();
  await quitWouldHaveCome();
  expect(pc.steps).toEqual(["quit"]);
});

onUnix("one that Windows does not start is told, the app stays, and the next press installs (#5309)", async () => {
  const pc = windowsInstall("may not run", 1);
  pc.hold();
  await pc.press(2);
  await quitWouldHaveCome();
  const said = "Windows did not start the installer as administrator";
  expect(pc.steps).toEqual(["asking", said]);
  expect(pc.ran()).toBe(`elevate ${pc.setup} --updated --force-run\n`);
  chmodSync(pc.setup, 0o755);
  await pc.press(3);
  expect(pc.steps).toEqual(["asking", said, "quit"]);
});

onUnix("while Windows asks for the administrator the app waits, and quits once the installer has started", async () => {
  for (const [installer, admin] of [
    ["may not run", false],
    ["starts", true],
  ] as const) {
    const pc = windowsInstall(installer, 0, admin);
    pc.hold();
    // oxlint-disable-next-line no-await-in-loop -- one press after the other
    await pc.press(1);
    expect(pc.steps).toEqual(["asking"]);
    // oxlint-disable-next-line no-await-in-loop -- as above
    await pc.press(2);
    expect(pc.steps).toEqual(["asking", "quit"]);
  }
});

onUnix("one that is gone is told with Windows' own words", async () => {
  const pc = windowsInstall("gone");
  pc.hold();
  await pc.press(1);
  await quitWouldHaveCome();
  expect(pc.steps).toEqual(["Windows could not open the installer: The system cannot find the file specified"]);
});

test("an updater without those parts is left alone", () => {
  const updater = { quitAndInstall: quiet };
  holdQuitUntilStarted(updater, { openPath: async () => "", asking: quiet, failed: quiet });
  expect(Object.keys(updater)).toEqual(["quitAndInstall"]);
});
