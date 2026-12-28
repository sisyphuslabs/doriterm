import { afterEach, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { askOnceForPassword } from "../src/main/deb-password.ts";

const require = createRequire(import.meta.url);
const { DebUpdater } = require(join(dirname(require.resolve("electron-updater")), "DebUpdater.js")) as {
  DebUpdater: { prototype: { doInstall(options: { isForceRunAfter: boolean }): boolean } };
};

const quiet = (): undefined => undefined;
const dirs: string[] = [];
const path = process.env["PATH"];
afterEach(() => {
  process.env["PATH"] = path;
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/**
 * electron-updater's own deb install, with programs of ours for the prompt and the package tools. `prompts` is how each
 * password prompt ends, in turn: 0 lets the command run, anything else is pkexec's own exit code.
 */
function debInstall(prompts: readonly number[], dpkg = 0) {
  const dir = mkdtempSync(join(tmpdir(), "deb-password-"));
  dirs.push(dir);
  const log = join(dir, "log");
  const program = (name: string, body: string): void => {
    writeFileSync(join(dir, name), `#!/bin/sh\n${body}\n`);
    chmodSync(join(dir, name), 0o755);
  };
  program("dpkg", `echo "dpkg $*" >> ${log}; exit ${dpkg}`);
  program("apt-get", `echo "apt-get $*" >> ${log}`);
  program(
    "pkexec",
    `echo prompt >> ${log}
n=$(grep -c prompt ${log})
code=$(echo "${prompts.join(" ")}" | cut -d " " -f "$n")
[ "$code" = 0 ] || exit "$code"
shift
exec "$@"`,
  );
  process.env["PATH"] = `${dir}:/usr/bin:/bin`;
  const errors: string[] = [];
  let relaunched = false;
  const updater = Object.create(DebUpdater.prototype) as typeof DebUpdater.prototype;
  Object.assign(updater, {
    app: { name: "Doriterm", relaunch: () => (relaunched = true) },
    _logger: { info: quiet, warn: quiet, error: quiet },
    downloadedUpdateHelper: { file: "/tmp/doriterm.deb" },
    dispatchError: (error: Error) => errors.push(error.message),
    isRunningAsRoot: () => false,
    determineSudoCommand: () => "pkexec",
  });
  return {
    updater,
    install: () => updater.doInstall({ isForceRunAfter: true }),
    errors,
    get relaunched(): boolean {
      return relaunched;
    },
    ran: (): string[] => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : []),
  };
}

const onLinux = test.skipIf(process.platform !== "linux");

// Why the wrapper is there: when electron-updater no longer does this, it can go.
onLinux("electron-updater alone asks a second time after a cancelled prompt, and calls that an update", () => {
  const deb = debInstall([126, 0]);
  expect(deb.install()).toBe(true);
  expect(deb.ran()).toEqual(["prompt", "prompt", "apt-get install -f -y"]);
  expect([deb.relaunched, deb.errors]).toEqual([true, []]);
});

onLinux("a cancelled prompt ends the install with its reason, and the next try asks again (#5099)", () => {
  const deb = debInstall([126, 0]);
  askOnceForPassword(deb.updater);
  expect(deb.install()).toBe(false);
  expect(deb.ran()).toEqual(["prompt"]);
  expect([deb.relaunched, deb.errors]).toEqual([false, ["The password prompt was cancelled"]]);
  expect(deb.install()).toBe(true);
  expect(deb.ran()).toEqual(["prompt", "prompt", "dpkg -i /tmp/doriterm.deb"]);
});

onLinux("a person who may not act as administrator reads that", () => {
  const deb = debInstall([127]);
  askOnceForPassword(deb.updater);
  expect(deb.install()).toBe(false);
  expect(deb.errors).toEqual(["This computer did not let you act as administrator"]);
});

onLinux("packages that miss something are still repaired after dpkg itself failed", () => {
  const deb = debInstall([0, 0], 1);
  askOnceForPassword(deb.updater);
  expect(deb.install()).toBe(true);
  expect(deb.ran()).toEqual(["prompt", "dpkg -i /tmp/doriterm.deb", "prompt", "apt-get install -f -y"]);
});

test("an updater that needs no password is left alone", () => {
  const updater = { quitAndInstall: () => undefined };
  askOnceForPassword(updater);
  expect(Object.keys(updater)).toEqual(["quitAndInstall"]);
});
