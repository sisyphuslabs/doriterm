import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { releasePublicKey, signRelease } from "@doriface/crypto";
import { join } from "node:path";
import { type HcInstallPhase, HcInstallError, installHc } from "./hc-install.ts";

/** A release server on port 0 serving one fake hc build for every target. */
interface Release {
  version: string;
  sha256?: string;
  script: string;
  /** The key the manifest is signed with; the trusted test key unless a case says otherwise. */
  signer?: Uint8Array;
}

/** The Doriterm release key as these tests see it: installHc is told to trust only this one. */
const releaseKey = crypto.getRandomValues(new Uint8Array(32));
const TRUSTED = [releasePublicKey(releaseKey)];

const dirs: string[] = [];
const scratch = (name: string): string => {
  const dir = mkdtempSync(join(tmpdir(), `dh-${name}-`));
  dirs.push(dir);
  return dir;
};

const hcScript = (version: string): string =>
  `#!/bin/sh\nif [ "$1" = "--version" ]; then echo "hc ${version}"; exit 0; fi\nexit 9\n`;

async function archive(script: string): Promise<Uint8Array> {
  const dir = scratch("build");
  writeFileSync(join(dir, "herdr-core"), script, { mode: 0o755 });
  writeFileSync(join(dir, "LICENSE"), "fixture\n");
  const tar = Bun.spawn(["tar", "-czf", "-", "-C", dir, "herdr-core", "LICENSE"], { stdout: "pipe" });
  const bytes = new Uint8Array(await new Response(tar.stdout).arrayBuffer());
  expect(await tar.exited).toBe(0);
  return bytes;
}

/**
 * Each script's archive is built once, so the sha256 the manifest announces is the hash of the very bytes the download
 * serves. Two tar runs need not give the same bytes: each writes its files anew, and tar records their times (whole
 * seconds in GNU tar, more on macOS), so a build per request served a different archive than the one hashed (#497).
 */
const builds = new Map<string, Promise<Uint8Array>>();
function built(script: string): Promise<Uint8Array> {
  let bytes = builds.get(script);
  if (bytes === undefined) {
    bytes = archive(script);
    builds.set(script, bytes);
  }
  return bytes;
}

let release: Release = { version: "0.1.18", script: hcScript("0.1.18") };
const requests: string[] = [];
let server: ReturnType<typeof Bun.serve> | undefined;

beforeAll(() => {
  server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: async (request) => {
      const url = new URL(request.url);
      requests.push(url.pathname + url.search);
      const bytes = await built(release.script);
      const sha256 = release.sha256 ?? new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
      const build = { url: `${url.origin}/core/${release.version}/hc.tar.gz`, sha256 };
      const targets = Object.fromEntries(
        ["linux-x86_64", "linux-aarch64", "macos-x86_64", "macos-aarch64"].map((target) => [target, build]),
      );
      const served = JSON.stringify({ version: release.version, generation: 1, targets });
      if (url.pathname === "/core/latest.json") return new Response(served);
      if (url.pathname === `/core/${release.version}/manifest.json.sig`) {
        return new Response(signRelease(new TextEncoder().encode(served), release.signer ?? releaseKey));
      }
      if (url.pathname === `/core/${release.version}/hc.tar.gz`) return new Response(bytes);
      return new Response("not found", { status: 404 });
    },
  });
});
afterAll(async () => {
  await server?.stop(true);
});
afterEach(() => {
  requests.length = 0;
  release = { version: "0.1.18", script: hcScript("0.1.18") };
  builds.clear();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** `doriface-host --install-hc` with `home` as HOME, against the fixture release server. */
async function cli(home: string): Promise<{ code: number; out: string; err: string }> {
  const proc = Bun.spawn([process.execPath, join(import.meta.dir, "cli.ts"), "--install-hc"], {
    env: { PATH: "/usr/bin:/bin", HOME: home, HERDR_RELEASES_URL: `http://127.0.0.1:${String(server?.port)}` },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [out, err, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { code, out, err };
}

async function install(home: string): Promise<{ phases: HcInstallPhase[]; done: Promise<unknown> }> {
  const phases: HcInstallPhase[] = [];
  const env = { PATH: "/usr/bin:/bin", HERDR_RELEASES_URL: `http://127.0.0.1:${String(server?.port)}/` };
  const done = installHc({ home, env, trustedKeys: TRUSTED, onPhase: (phase) => phases.push(phase) });
  return { phases, done };
}

const failure = async (done: Promise<unknown>): Promise<HcInstallError> => {
  const error: unknown = await done.then(
    () => undefined,
    (reason: unknown) => reason,
  );
  if (!(error instanceof HcInstallError)) throw new Error(`expected an HcInstallError, got ${String(error)}`);
  return error;
};

describe.skipIf(process.platform === "win32")("installing herdr-core from a release server", () => {
  test("verifies, runs and installs it into ~/.local/bin with hc beside it, reporting each phase", async () => {
    const home = scratch("home");
    const { phases, done } = await install(home);
    const bin = join(home, ".local", "bin");
    expect(await done).toEqual({ version: "0.1.18", path: join(bin, "herdr-core"), action: "installed" });
    expect(phases).toEqual(["manifest", "signature", "download", "verify", "extract", "check", "install"]);
    expect(lstatSync(join(bin, "herdr-core")).mode & 0o777).toBe(0o755);
    expect(readFileSync(join(bin, "herdr-core"), "utf8")).toBe(hcScript("0.1.18"));
    expect(readlinkSync(join(bin, "hc"))).toBe("herdr-core");
    expect(existsSync(join(bin, "herdr-core.new"))).toBe(false);
    expect(requests).toEqual([
      "/core/latest.json",
      "/core/0.1.18/manifest.json.sig",
      "/core/0.1.18/hc.tar.gz?src=install",
    ]);
  });

  test.skipIf(process.getuid?.() === 0)(
    "a download folder that cannot be removed does not fail the install that is done (#4744)",
    async () => {
      const home = scratch("home");
      const note = join(scratch("left"), "folder");
      const lock = `if [ "$1" = "--version" ]; then dirname "$0" > '${note}'; chmod 555 "$(dirname "$0")"; fi\n`;
      release = { version: "0.1.18", script: hcScript("0.1.18").replace("#!/bin/sh\n", `#!/bin/sh\n${lock}`) };
      const { done } = await install(home);
      const path = join(home, ".local", "bin", "herdr-core");
      const result = await done.catch((error: unknown) => error);
      const left = readFileSync(note, "utf8").trim();
      dirs.push(join(left, ".."));
      expect(existsSync(left)).toBe(true);
      chmodSync(left, 0o755);
      expect(result).toEqual({ version: "0.1.18", path, action: "installed" });
    },
  );

  test("a build the caller ships is checked against its pinned sha256 and installed with no request at all (#4744)", async () => {
    const home = scratch("home");
    const path = join(scratch("shipped"), "core.tar.gz");
    const bytes = await built(hcScript("0.1.23"));
    writeFileSync(path, bytes);
    const sha256 = new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
    const phases: HcInstallPhase[] = [];
    const installShipped = (shipped: { path: string; version: string; sha256: string }) =>
      installHc({ home, env: { PATH: "/usr/bin:/bin" }, shipped, onPhase: (phase) => phases.push(phase) });

    await expect(installShipped({ path, version: "0.1.23", sha256: "0".repeat(64) })).rejects.toMatchObject({
      phase: "verify",
    });
    expect(existsSync(join(home, ".local", "bin", "herdr-core"))).toBe(false);
    phases.length = 0;

    expect(await installShipped({ path, version: "0.1.23", sha256 })).toMatchObject({
      version: "0.1.23",
      action: "installed",
    });
    expect(phases).toEqual(["verify", "extract", "check", "install"]);
    expect(requests).toEqual([]);
  });

  test("a computer herdr-core has no build for is refused before any request, and says so by its phase (#4744)", async () => {
    const error = await failure(
      installHc({ home: scratch("home"), env: {}, trustedKeys: TRUSTED, platform: "win32", arch: "arm64" }),
    );
    expect(error.phase).toBe("target");
    expect(requests).toEqual([]);
  });

  test("a tampered archive served with its own same-origin sha256 is refused before any download: only a trusted key's signature counts", async () => {
    release = {
      version: "0.1.18",
      script: hcScript("0.1.18 tampered"),
      signer: crypto.getRandomValues(new Uint8Array(32)),
    };
    const home = scratch("home");
    const { phases, done } = await install(home);
    const error = await failure(done);
    expect([error.phase, error.message]).toEqual([
      "signature",
      "the core manifest's signature is not one this host trusts; nothing was downloaded",
    ]);
    expect(phases).toEqual(["manifest", "signature"]);
    expect(requests).toEqual(["/core/latest.json", "/core/0.1.18/manifest.json.sig"]);
    expect(existsSync(join(home, ".local"))).toBe(false);
  });

  test("a latest.json whose version is not a plain version is refused before any signature or archive is fetched", async () => {
    release = { version: "../../elsewhere", script: hcScript("0.1.18") };
    const home = scratch("home");
    const error = await failure((await install(home)).done);
    expect([error.phase, error.message]).toEqual(["manifest", "the release manifest names no version"]);
    expect(requests).toEqual(["/core/latest.json"]);
  });

  test("a signed manifest older than the herdr-core already installed is refused before any download: no rollback", async () => {
    const home = scratch("home");
    const bin = join(home, ".local", "bin");
    mkdirSync(bin, { recursive: true });
    writeFileSync(join(bin, "herdr-core"), hcScript("0.1.19"), { mode: 0o755 });
    const { phases, done } = await install(home);
    const error = await failure(done);
    expect([error.phase, error.message]).toEqual([
      "manifest",
      "herdr-core 0.1.18 is older than the installed 0.1.19; nothing was downloaded",
    ]);
    expect(phases).toEqual(["manifest", "signature"]);
    expect(requests).toEqual(["/core/latest.json", "/core/0.1.18/manifest.json.sig"]);
    expect(readFileSync(join(bin, "herdr-core"), "utf8")).toBe(hcScript("0.1.19"));
  });

  test("a download whose sha256 does not match is refused and nothing is installed", async () => {
    release = { ...release, sha256: "0".repeat(64) };
    const home = scratch("home");
    const { phases, done } = await install(home);
    const error = await failure(done);
    expect(error.phase).toBe("verify");
    expect(error.message).toStartWith("the download is damaged (checksum mismatch: expected 000");
    expect(error.message).toEndWith("nothing was installed");
    expect(phases).toEqual(["manifest", "signature", "download", "verify"]);
    expect(existsSync(join(home, ".local"))).toBe(false);
  });

  test("an hc already there is swapped through its own update --from, so its terminals keep running", async () => {
    const home = scratch("home");
    const bin = join(home, ".local", "bin");
    mkdirSync(bin, { recursive: true });
    // The old hc takes the new one the way hc update --from does: it copies it over itself.
    const old = `#!/bin/sh\nif [ "$1" = update ] && [ "$2" = --from ]; then echo "$3" > "${bin}/updated-from"; cp "$3" "$0"; exit 0; fi\necho "hc 0.1.16"\n`;
    writeFileSync(join(bin, "herdr-core"), old, { mode: 0o755 });
    const { done } = await install(home);
    expect(await done).toEqual({ version: "0.1.18", path: join(bin, "herdr-core"), action: "updated" });
    expect(readFileSync(join(bin, "updated-from"), "utf8")).toEndWith("/herdr-core\n");
    expect(readFileSync(join(bin, "herdr-core"), "utf8")).toBe(hcScript("0.1.18"));
    expect(requests).toContain("/core/0.1.18/hc.tar.gz?src=update");
  });

  test("a build that does not run here, or one older than the floor, is refused before anything is installed", async () => {
    release = { version: "0.1.18", script: "#!/bin/sh\necho 'wrong arch' >&2\nexit 126\n" };
    const broken = scratch("home");
    const run = await failure((await install(broken)).done);
    expect([run.phase, run.message]).toEqual([
      "check",
      "the downloaded herdr-core does not run on this computer: wrong arch",
    ]);
    expect(existsSync(join(broken, ".local"))).toBe(false);

    release = { version: "0.1.16", script: hcScript("0.1.16") };
    const old = scratch("home");
    const floor = await failure((await install(old)).done);
    expect([floor.phase, floor.message]).toEqual([
      "manifest",
      "herdr-core 0.1.16 is older than 0.1.17, which Doriterm needs",
    ]);
    expect(existsSync(join(old, ".local"))).toBe(false);
  });

  test("doriface-host --install-hc trusts only the keys compiled into it: a manifest signed by any other key exits 1 with the cause and no usage", async () => {
    const home = scratch("home");
    const rejected = await cli(home);
    expect(rejected.code).toBe(1);
    expect(rejected.err).toContain("installing herdr-core: signature");
    expect(rejected.err).toContain(
      "doriface-host --install-hc: the core manifest's signature is not one this host trusts; nothing was downloaded",
    );
    expect(rejected.err).not.toContain("usage:");
    expect(existsSync(join(home, ".local"))).toBe(false);
    expect(requests).toEqual(["/core/latest.json", "/core/0.1.18/manifest.json.sig"]);
  });
});
