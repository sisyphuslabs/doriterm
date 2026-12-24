import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { updateWaits } from "../src/main/mac-app-keeper.ts";
import { dismissInstaller, shipItState } from "../src/main/mac-installer-job.ts";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const JOB = "gui/501/dev.omo.doriface.ShipIt";
/** launchd with Squirrel's job on its list; `looks` is how often it still shows the job after it was told to remove it. */
function launchd({ looks = 0, answers = true } = {}) {
  const caches = mkdtempSync(join(tmpdir(), "mac-job-"));
  roots.push(caches);
  const state = shipItState(caches, "dev.omo.doriface");
  mkdirSync(join(dirname(state), "update.abc"), { recursive: true });
  writeFileSync(state, JSON.stringify({ updateBundleURL: `file://${join(dirname(state), "update.abc")}/` }));
  const asked: string[] = [];
  const logged: string[] = [];
  let left = looks;
  return {
    asked,
    logged,
    caches,
    state,
    dismiss: () =>
      dismissInstaller({
        bundleId: "dev.omo.doriface",
        caches,
        uid: 501,
        log: (line) => logged.push(line),
        sleep: async () => undefined,
        run: async (program, args) => {
          asked.push([program, ...args].join(" "));
          if (args[0] !== "print") return 0;
          if (!answers) return undefined;
          return left-- > 0 ? 0 : 113;
        },
      }),
  };
}

test("the job goes first, and once it is gone what the installer remembers", async () => {
  const mac = launchd({ looks: 2 });
  expect(updateWaits(mac.caches, "dev.omo.doriface")).toBe(true);
  await mac.dismiss();
  expect(mac.asked).toEqual([
    `/bin/launchctl bootout ${JOB}`,
    `/bin/launchctl print ${JOB}`,
    `/bin/launchctl print ${JOB}`,
    `/bin/launchctl print ${JOB}`,
    "/usr/bin/defaults -currentHost delete dev.omo.doriface.ShipIt SQRLInstallerOwnedBundle",
    "/usr/bin/defaults -currentHost delete dev.omo.doriface.ShipIt SQRLShipItInstallationAttempts",
  ]);
  expect([updateWaits(mac.caches, "dev.omo.doriface"), mac.logged]).toEqual([false, []]);
});

test.each([
  ["stays on the list", { looks: 1_000 }],
  ["cannot be asked for", { answers: false }],
])("a job that %s keeps what its installer needs, and the log says so", async (_, how) => {
  const mac = launchd(how);
  await mac.dismiss();
  expect(existsSync(mac.state)).toBe(true);
  expect(mac.asked.some((command) => command.includes("defaults"))).toBe(false);
  expect(mac.logged).toEqual([
    `previous version: ${JOB} could not be taken away, so Squirrel's installer may come back`,
  ]);
});
