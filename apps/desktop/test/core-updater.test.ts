import { expect, test } from "bun:test";
import { releasePublicKeys } from "@doriface/crypto";
import { releaseSecret, signedFiles } from "@doriface/crypto/testing";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CoreUpdater } from "../src/main/core-updater.ts";
import { backupCore } from "../src/main/core-update-backup.ts";
import type { HostContext } from "../src/main/host-command.ts";

const RELEASE = "0.1.22";
const INSTALLED = "0.1.21";

function executable(version: string, running: string, address = "t1") {
  return `#!/bin/sh
set -eu
case "$1" in
  --version) printf '%s\\n' 'hc ${version}';;
  server) printf '%s\\n' '{"installed_by":null,"version":"${running}"}';;
  ls) printf '%s\\n' '{"terminals":[{"address":"${address}"}]}';;
  update)
    if [ "$2" = '--from' ]; then source="$3"; elif [ "$3" = '--from' ]; then source="$4"; else exit 3; fi
    cp "$source" "$0.new"
    chmod 755 "$0.new"
    mv "$0.new" "$0"
    ;;
  *) exit 2;;
esac
`;
}

async function fixture(
  options: { running?: string; address?: string; foreign?: boolean; managed?: boolean; generation?: number } = {},
) {
  const home = await mkdtemp(join(tmpdir(), "dori-core-update-"));
  const bin = join(home, "install");
  await mkdir(bin);
  const installed = join(bin, "herdr-core");
  const candidate = join(home, "herdr-core");
  const original = executable(INSTALLED, INSTALLED);
  await writeFile(installed, original, { mode: 0o755 });
  await writeFile(candidate, executable(RELEASE, options.running ?? RELEASE, options.address), { mode: 0o755 });
  const tar = Bun.spawn(["tar", "-czf", "-", "-C", home, "herdr-core"], { stdout: "pipe" });
  const bytes = new Uint8Array(await new Response(tar.stdout).arrayBuffer());
  expect(await tar.exited).toBe(0);
  const key = releaseSecret();
  const requested: string[] = [];
  let version = RELEASE;
  const feed = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      const { pathname, origin } = new URL(request.url);
      requested.push(pathname);
      const build = { url: origin + "/archive", sha256: new Bun.CryptoHasher("sha256").update(bytes).digest("hex") };
      const targets = Object.fromEntries(["linux-x86_64", "linux-aarch64"].map((arch) => [arch, build]));
      const manifest = JSON.stringify({ version, generation: options.generation ?? 1, targets });
      if (pathname === "/core/latest.json" || pathname === `/core/${RELEASE}/manifest.json`)
        return new Response(manifest);
      const signature = signedFiles(`/core/${RELEASE}/manifest.json`, manifest, key)[pathname];
      if (signature !== undefined) return new Response(signature);
      if (pathname === "/archive") return new Response(bytes);
      return new Response("missing", { status: 404 });
    },
  });
  const context: HostContext = {
    home,
    packaged: false,
    appPath: home,
    resourcesPath: home,
    platform: "linux",
    env: { PATH: "/usr/bin:/bin", HOME: home, HC_INSTALL_DIR: bin, HERDR_RELEASES_URL: feed.url.origin },
  };
  return {
    updater: new CoreUpdater(
      context,
      () => (options.managed ? candidate : installed),
      releasePublicKeys(options.foreign ? releaseSecret(0) : key),
    ),
    installed,
    original,
    requested,
    changeRelease: (other: string) => {
      version = other;
    },
    async [Symbol.asyncDispose]() {
      await feed.stop();
      await rm(home, { recursive: true, force: true });
    },
  };
}

const unix = test.skipIf(process.platform === "win32");
unix("refuses an executable outside the user install", async () => {
  await using core = await fixture({ managed: true });
  expect((await core.updater.check()).state).toBe("unavailable");
  expect(core.requested).toEqual([]);
});
unix("a checked update leaves the installation unchanged when cancelled", async () => {
  await using core = await fixture();
  const offer = await core.updater.check();
  expect(offer).toEqual({ state: "available", current: INSTALLED, version: RELEASE });
  expect(await core.updater.apply(async () => false)).toEqual(offer);
  expect(await readFile(core.installed, "utf8")).toBe(core.original);
  expect(core.requested).not.toContain("/archive");
});
unix("a changed installation requires checking again before updating", async () => {
  await using core = await fixture();
  await core.updater.check();
  const changed = `${core.original}\n# changed by another installer`;
  await writeFile(core.installed, changed);
  expect((await core.updater.apply(async () => true)).state).toBe("unavailable");
  expect(await readFile(core.installed, "utf8")).toBe(changed);
});
unix("restores the prior executable when the new core does not come back", async () => {
  await using core = await fixture({ running: INSTALLED });
  await core.updater.check();
  expect(await core.updater.apply(async () => true)).toEqual({ state: "restored", version: INSTALLED });
  expect(await readFile(core.installed, "utf8")).toBe(core.original);
});
unix("only a signed, compatible release is offered", async () => {
  await using core = await fixture({ foreign: true });
  expect(await core.updater.check()).toMatchObject({ state: "failed", message: expect.stringContaining("signature") });
  expect(core.requested).not.toContain("/archive");
  await using incompatible = await fixture({ generation: 2 });
  expect((await incompatible.updater.check()).state).toBe("unavailable");
});
unix("a confirmed release is installed from its pinned manifest and keeps the terminal", async () => {
  await using core = await fixture();
  await core.updater.check();
  expect(await core.updater.apply(async () => true)).toEqual({ state: "updated", version: RELEASE });
  expect(core.requested).toEqual([
    "/core/latest.json",
    `/core/${RELEASE}/manifest.json.sig`,
    `/core/${RELEASE}/manifest.json.mldsa65.sig`,
    `/core/${RELEASE}/manifest.json`,
    `/core/${RELEASE}/manifest.json.sig`,
    `/core/${RELEASE}/manifest.json.mldsa65.sig`,
    "/archive",
  ]);
  expect(await readFile(core.installed, "utf8")).toBe(executable(RELEASE, RELEASE));
});
unix("the signed version must still match the one the user confirmed", async () => {
  await using core = await fixture();
  await core.updater.check();
  core.changeRelease("0.1.23");
  expect(await core.updater.apply(async () => true)).toMatchObject({
    state: "failed",
    message: expect.stringContaining("version requested"),
  });
  expect(core.requested).not.toContain("/archive");
  expect(await readFile(core.installed, "utf8")).toBe(core.original);
});
unix("a new core missing the previous terminal cannot report success", async () => {
  await using core = await fixture({ address: "t2" });
  await core.updater.check();
  expect(await core.updater.apply(async () => true)).toMatchObject({
    state: "failed",
    message: expect.stringContaining("t1"),
  });
});

test("a Windows rollback keeps the executable and its ConPTY files together", async () => {
  const dir = await mkdtemp(join(tmpdir(), "dori-windows-"));
  try {
    const binary = join(dir, "herdr-core.exe");
    await mkdir(join(dir, "conpty"));
    await writeFile(binary, "core");
    await writeFile(join(dir, "conpty", "conpty.dll"), "dll");
    const backup = await backupCore(binary, "win32");
    try {
      expect(await readFile(backup.executable, "utf8")).toBe("core");
      expect(await readFile(join(backup.directory, "conpty", "conpty.dll"), "utf8")).toBe("dll");
    } finally {
      await rm(backup.directory, { recursive: true, force: true });
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
unix("a Mac rollback backs up the signed bundle behind the selected link", async () => {
  const dir = await mkdtemp(join(tmpdir(), "dori-mac-"));
  try {
    const bundle = join(dir, "Herdr Core.app", "Contents");
    await mkdir(join(bundle, "MacOS"), { recursive: true });
    await writeFile(join(bundle, "MacOS", "herdr-core"), "core");
    await writeFile(join(bundle, "Info.plist"), "metadata");
    const binary = join(dir, "herdr-core");
    await symlink(join(bundle, "MacOS", "herdr-core"), binary);
    const backup = await backupCore(binary, "darwin");
    try {
      expect(await readFile(backup.executable, "utf8")).toBe("core");
      expect(await readFile(join(backup.directory, "Herdr Core.app", "Contents", "Info.plist"), "utf8")).toBe(
        "metadata",
      );
    } finally {
      await rm(backup.directory, { recursive: true, force: true });
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
