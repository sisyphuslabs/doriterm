#!/usr/bin/env bun
/**
 * Rehearses an update before it is released (#5055): two packages of this checkout, built with the e2e release keys, and
 * a get.doriterm.com on this computer (local-feed.ts). The app downloads, checks and installs the newer one when a person
 * presses Restart to update, and comes back by itself with its settings. A second AppImage has its installer's move broken
 * after the old file is gone: that app must still be there.
 *
 *   bun run pack:rehearsal AppImage && xvfb-run bun run rehearse dist/rehearsal/9.0.1/*.AppImage dist/rehearsal/9.0.2/*.AppImage
 *
 * A deb must be installed already, by somebody who may update it without a password. update-check.yml does the same with
 * two published releases.
 */
import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { installedApp, type InstalledApp, type Release } from "./installed-app.ts";
import { localFeed } from "./local-feed.ts";
import { openApp, say } from "./terminal.ts";

const versionOf = (image: string): string => /\d+\.\d+\.\d+/.exec(basename(image))?.[0] ?? "";
const release = (image: string): Release => ({
  version: versionOf(image),
  sha256: createHash("sha256").update(readFileSync(image)).digest("hex"),
});
const [oldImage, newImage] = process.argv.slice(2);
if (oldImage === undefined || newImage === undefined) throw new Error("rehearse.ts <old package> <new package>");
const DEB = oldImage.endsWith(".deb");
const [old, next] = [release(oldImage), release(newImage)];
const MARK = "update-rehearsal";
// Each computer below gets a temporary folder of its own.
const TEMPORARY = tmpdir();

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
async function until(what: string, ms: number, holds: () => boolean): Promise<void> {
  const deadline = Date.now() + ms;
  while (!holds()) {
    if (Date.now() > deadline) throw new Error(`${what} did not happen in ${ms / 1000} s`);
    // oxlint-disable-next-line no-await-in-loop -- the app works outside this process; its state is read again
    await sleep(250);
  }
}
async function end(app: InstalledApp): Promise<void> {
  for (const pid of app.mainPids()) process.kill(pid);
  await until("the end of the app", 30_000, () => app.mainPids().length === 0);
}

/** An installed old version on a computer of its own; `run` starts once it offers the update. */
async function computer(
  name: string,
  run: (pc: {
    app: InstalledApp;
    files: () => string[];
    open: () => ReturnType<typeof openApp>;
    page: Awaited<ReturnType<typeof openApp>>;
  }) => Promise<void>,
  path = "",
): Promise<void> {
  const root = mkdtempSync(join(TEMPORARY, "rehearse-"));
  const [apps, home, temporary] = [join(root, "apps"), join(root, "home"), join(root, "tmp")];
  for (const folder of [apps, home, temporary]) mkdirSync(folder, { recursive: true });
  const installed = DEB ? "/opt/Doriterm/Doriterm" : join(apps, basename(oldImage ?? ""));
  if (!DEB) copyFileSync(oldImage ?? "", installed);
  const feed = await localFeed(newImage ?? "", next.version, next.sha256, root);
  Object.assign(process.env, feed.env, { HOME: home, XDG_CONFIG_HOME: join(home, ".config"), DORITERM_UPDATES: "on" });
  Object.assign(process.env, {
    TMPDIR: temporary,
    XDG_CACHE_HOME: join(home, ".cache"),
    PATH: `${path}${process.env["PATH"] ?? ""}`,
  });
  const app = installedApp(DEB ? "deb" : "appimage", installed, [old, next]);
  // Chromium runs as root, in a container for one, only without its sandbox.
  const sandbox = process.getuid?.() === 0 ? ["--no-sandbox"] : [];
  const open = () => openApp(app.exe(), [...feed.args, ...sandbox, "--disable-gpu"]);
  try {
    const page = await open();
    await page.evaluate((mark) => localStorage.setItem(mark, "kept"), MARK);
    await page.getByText(`Doriterm ${next.version} is ready`).first().waitFor({ timeout: 120_000 });
    await run({ app, page, open, files: () => readdirSync(apps).toSorted() });
    say(`${name}: PASS`);
  } catch (error) {
    say(`${name}: asked ${feed.asked.join(" ")}; refused ${[...new Set(feed.refused)].join(" ")}`);
    say(`${name}: the app's folder holds ${readdirSync(apps).join(" ")}`);
    throw error;
  } finally {
    await end(app);
    feed.close();
    // An AppImage takes its mount away once its last process is gone.
    await until(
      "the end of the app's mounts",
      15_000,
      () => !readdirSync(temporary).some((file) => file.startsWith(".mount_")),
    );
    rmSync(root, { recursive: true, force: true });
  }
}

await computer("an update that goes well", async ({ app, page, files, open }) => {
  const before = app.mainPids();
  await page.getByRole("button", { name: "Restart to update" }).first().click();
  await until("the restart into the new version", 60_000, () => {
    const now = app.mainPids();
    return app.version() === next.version && now.length > 0 && now.every((pid) => !before.includes(pid));
  });
  await until("the end of the old version's second name", 60_000, () => files().length <= 1);
  await end(app);
  const again = await open();
  const kept = await again.evaluate((mark) => localStorage.getItem(mark), MARK);
  if (kept !== "kept") throw new Error("the settings did not outlive the update");
});

// dpkg unpacks beside the installed files before it replaces them; there is no move of ours to break.
if (DEB) process.exit(0);
const broken = mkdtempSync(join(TEMPORARY, "rehearse-mv-"));
writeFileSync(join(broken, "mv"), `#!/bin/sh\ntouch "$0.asked"\necho 'mv: broken for this rehearsal' >&2\nexit 1\n`, {
  mode: 0o755,
});
await computer(
  "an update whose move breaks",
  async ({ app, page, files }) => {
    const [before, pids] = [files(), app.mainPids()];
    await page.getByRole("button", { name: "Restart to update" }).first().click();
    await until("the move that breaks", 30_000, () => existsSync(join(broken, "mv.asked")));
    await until("the old version's return to its place", 10_000, () => files().join() === before.join());
    if (app.version() !== old.version) throw new Error("the old version is not in its place");
    if (app.mainPids().join() !== pids.join()) throw new Error("the app did not keep running");
  },
  `${broken}:`,
).finally(() => rmSync(broken, { recursive: true, force: true }));
process.exit(0);
