import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { releasePublicKeys, signRelease } from "@doriface/crypto";
import { releaseSecret, withForeignMldsa } from "@doriface/crypto/testing";
import { notUpdatable, updatableBinary, verifyReleaseCommand } from "../commands/update.ts";
import { inRollout, rolloutPlace, updaterId } from "./rollout.ts";
import { CHECK_EVERY_MS, FIRST_CHECK_MS, scheduleSelfUpdate } from "./schedule.ts";
import type { UpdateOutcome } from "./self-update.ts";

const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })));
const scratch = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "self-update-"));
  dirs.push(dir);
  return dir;
};

test("the updater id is made once, kept private, and places the host by its hash alone", () => {
  const dir = scratch();
  const id = updaterId(join(dir, "state"));
  expect(updaterId(join(dir, "state"))).toBe(id);
  expect(statSync(join(dir, "state", "updater-id")).mode & 0o777).toBe(0o600);
  const place = rolloutPlace(id);
  expect(place >= 0 && place < 100).toBe(true);
  expect([inRollout(id, 0), inRollout(id, 100)]).toEqual([false, true]);
  const places = Array.from({ length: 2000 }, () => rolloutPlace(crypto.randomUUID()));
  const share = places.filter((p) => p < 25).length / places.length;
  expect(share > 0.2 && share < 0.3).toBe(true);
});

test("the service checks five minutes after start, then every six hours with jitter, and stops once updated", async () => {
  const timers: number[] = [];
  const runs: (() => void)[] = [];
  const outcomes: (UpdateOutcome | Error)[] = [
    { kind: "held", version: "0.1.17", rollout: 10 },
    new Error("get.doriterm.com answered HTTP 503"),
    { kind: "updated", version: "0.1.17" },
  ];
  const logged: string[] = [];
  const updated: string[] = [];
  scheduleSelfUpdate({
    check: async () => {
      const next = outcomes.shift();
      if (next instanceof Error) throw next;
      if (next === undefined) throw new Error("no more checks expected");
      return next;
    },
    onUpdated: (version) => updated.push(version),
    log: (line) => logged.push(line),
    timer: (run, ms) => {
      timers.push(ms);
      runs.push(run);
    },
    random: () => 0.5,
  });
  const tick = async (): Promise<void> => {
    runs.shift()?.();
    await Bun.sleep(0);
  };
  await tick();
  await tick();
  await tick();
  expect(timers).toEqual([FIRST_CHECK_MS, CHECK_EVERY_MS + 15 * 60 * 1000, CHECK_EVERY_MS + 15 * 60 * 1000]);
  expect(logged).toEqual([
    "doriface-host 0.1.17 is rolling out to 10% of hosts, not yet this one",
    "self-update: get.doriterm.com answered HTTP 503",
    "doriface-host 0.1.17 is installed; restarting into it",
  ]);
  expect(updated).toEqual(["0.1.17"]);
  expect(runs).toEqual([]);
});

test("verify-release accepts SHA256SUMS.txt only with both signatures by trusted keys", async () => {
  const dir = scratch();
  const key = releaseSecret();
  const trusted = releasePublicKeys(key);
  const sums = join(dir, "SHA256SUMS.txt");
  const [ed25519, mldsa65] = [`${sums}.sig`, `${sums}.mldsa65.sig`];
  const text = `${"a".repeat(64)}  doriface-host-linux-x64\n`;
  const signature = signRelease(new TextEncoder().encode(text), key);
  await Bun.write(sums, text);
  await Bun.write(ed25519, signature.ed25519);
  await Bun.write(mldsa65, signature.mldsa65);
  const said: string[] = [];
  const verify = (keys = trusted) => verifyReleaseCommand([sums, ed25519, mldsa65], (line) => said.push(line), keys);
  expect(await verify()).toBe(0);
  expect(await verify({ ed25519: [], mldsa65: [] })).toBe(1);
  await Bun.write(mldsa65, withForeignMldsa(text, signature).mldsa65);
  expect(await verify()).toBe(1);
  await Bun.write(mldsa65, signature.mldsa65);
  await Bun.write(sums, `${"b".repeat(64)}  doriface-host-linux-x64\n`);
  expect(await verify()).toBe(1);
  // An installer from before ML-DSA names two files: refused, never judged on Ed25519 alone.
  await expect(verifyReleaseCommand([sums, ed25519], (line) => said.push(line), trusted)).rejects.toThrow("usage:");
  expect(said[0]).toBe("SHA256SUMS.txt is signed by a Doriterm release key\n");
});

test("only a built doriface-host replaces itself, never bun running the source", () => {
  expect(updatableBinary("/home/a/.local/bin/doriface-host")).toBe("/home/a/.local/bin/doriface-host");
  expect(updatableBinary("/tmp/doriface-host-linux-x64")).toBe("/tmp/doriface-host-linux-x64");
  expect(updatableBinary("/home/a/.bun/bin/bun")).toBeUndefined();
  expect(updatableBinary("/Applications/Doriterm.app/Contents/MacOS/Doriterm")).toBeUndefined();
  // The desktop app's own host is the app's to update, never the command's (#1983).
  for (const bundled of [
    "/Applications/Doriterm.app/Contents/Resources/bin/doriface-host",
    "/opt/Doriterm/resources/bin/doriface-host",
    "/tmp/.mount_DoriteXYZ/resources/bin/doriface-host",
  ])
    expect([bundled, updatableBinary(bundled)]).toEqual([bundled, undefined]);
});

test("why a binary is not updated names the case: the desktop app's own host, or no built doriface-host (#2297)", () => {
  expect(notUpdatable("/opt/Doriterm/resources/bin/doriface-host")).toBe(
    "/opt/Doriterm/resources/bin/doriface-host is the host inside the desktop app, which the app's own update replaces",
  );
  expect(notUpdatable("/home/a/.bun/bin/bun")).toBe(
    "/home/a/.bun/bin/bun is not a built doriface-host (bun running the source), so there is nothing to replace",
  );
  expect(notUpdatable("/home/a/.local/bin/doriface-host")).toBeUndefined();
});
