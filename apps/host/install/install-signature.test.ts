import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { RELEASE_PUBLIC_KEYS, signRelease } from "@doriface/crypto";
import { releaseSecret, signatureFiles, signedFiles, withForeignMldsa } from "@doriface/crypto/testing";
import { install, removeRigs, rig, SCRIPT, sha256, stub, trusting, type Rig } from "./install-rig.ts";

// Each case runs the real installer; see install.test.ts for how this budget was measured (#2487). The Perl checks do
// their Ed25519 and ML-DSA-65 arithmetic in pure Perl, six checks in a run, so their cases keep a wider margin.
setDefaultTimeout(30_000);
afterEach(removeRigs);

const SECRET = releaseSecret(7);
const BIN = (r: Rig): string => join(r.home, ".local", "bin", "doriface-host");
// The verifier tools this machine has, after the rig's stubs; a stub that fails hides the real tool behind it.
const TOOLS = [...new Set(["python3", "perl", "openssl"].map((tool) => dirname(Bun.which(tool) ?? "/usr/bin/x")))];
const sumsOf = (r: Rig): string => readFileSync(join(r.release, "SHA256SUMS.txt"), "utf8");
const hide = (r: Rig, ...tools: readonly string[]): void => {
  for (const tool of tools) stub(r.stubs, tool, "exit 1");
};

const write = (dir: string, files: Record<string, string>): void => {
  for (const [name, body] of Object.entries(files)) writeFileSync(join(dir, name), body);
};

/** A rig whose installer trusts the test keys in place of the release keys, and whose release those keys signed. */
function signedRig(system: "Linux" | "Darwin" = "Linux", since = "0.1.63"): Rig {
  const r = rig(system);
  const script = join(r.root, "install.sh");
  writeFileSync(
    script,
    trusting(readFileSync(SCRIPT, "utf8"), SECRET).replace(/^MLDSA65_SINCE=".*"$/m, `MLDSA65_SINCE="${since}"`),
  );
  write(r.release, signedFiles("SHA256SUMS.txt", sumsOf(r), SECRET));
  return { ...r, script };
}

/** Replaces the release's ML-DSA-65 signature with another key's, and leaves its Ed25519 signature valid. */
const breakMldsa = (r: Rig): void => {
  const signature = signRelease(new TextEncoder().encode(sumsOf(r)), SECRET);
  write(r.release, signatureFiles("SHA256SUMS.txt", withForeignMldsa(sumsOf(r), signature)));
};

const ranDownload = (calls: readonly string[]): boolean =>
  calls.some((call) => call.startsWith("doriface-host verify"));

describe("install.sh checks SHA256SUMS.txt's signature itself", () => {
  test("carries exactly the release keys the shipped builds trust", () => {
    const script = readFileSync(SCRIPT, "utf8");
    const listed = (name: string) => new RegExp(`^${name}="(.*)"$`, "m").exec(script)?.[1]?.split(" ");
    expect(listed("RELEASE_KEYS")).toEqual([...RELEASE_PUBLIC_KEYS.ed25519]);
    expect(listed("RELEASE_MLDSA65_KEYS")).toEqual([...RELEASE_PUBLIC_KEYS.mldsa65]);
  });

  test("a signature that does not verify stops the install before any downloaded byte runs", () => {
    const r = rig("Linux");
    const ran = join(r.root, "ran");
    // A download that matches SHA256SUMS.txt and leaves a mark whenever it is run, with any argument.
    const host = `#!/bin/sh\necho "$*" >> "${ran}"\n`;
    writeFileSync(join(r.release, "doriface-host-linux-x64"), host);
    writeFileSync(join(r.release, "SHA256SUMS.txt"), `${sha256(host)}  doriface-host-linux-x64\n`);
    writeFileSync(join(r.release, "SHA256SUMS.txt.sig"), `${Buffer.alloc(64).toString("base64")}\n`);
    const run = install(r, ["--version", "v0.1.63", "--no-pair"]);
    expect(existsSync(ran)).toBe(false);
    expect(run.code).toBe(1);
    expect(run.err).toContain("SHA256SUMS.txt is not signed by a Doriterm release key; nothing was installed");
    expect(existsSync(BIN(r))).toBe(false);
    expect(run.calls).toEqual(["systemctl --user show-environment"]);
  });

  for (const [tool, hidden] of [
    ["openssl", []],
    ["python3", ["openssl"]],
    ["perl", ["openssl", "python3"]],
  ] as const) {
    test(`a release its key signed installs, checked by ${tool}, with the same output as before`, () => {
      const r = signedRig();
      hide(r, ...hidden);
      const run = install(r, ["--version", "v0.1.63", "--no-service", "--no-pair"], TOOLS);
      expect(run.err).toBe("");
      expect(run.code).toBe(0);
      expect(run.out).toContain(
        "\nSHA256SUMS.txt is signed by a Doriterm release key\nDoriterm: installed doriface-host at",
      );
      expect(ranDownload(run.calls)).toBe(false);
      expect(existsSync(BIN(r))).toBe(true);
    });

    test(`a valid Ed25519 signature beside a bad ML-DSA-65 one installs nothing, checked by ${tool} (#3404)`, () => {
      const r = signedRig();
      breakMldsa(r);
      hide(r, ...hidden);
      const run = install(r, ["--version", "v0.1.140", "--no-service", "--no-pair"], TOOLS);
      expect(run.code).toBe(1);
      expect(run.err).toContain("SHA256SUMS.txt is not signed by a Doriterm release key; nothing was installed");
      expect(ranDownload(run.calls)).toBe(false);
      expect(existsSync(BIN(r))).toBe(false);
    });
  }

  test("from the first release signed with both keys on, one without its ML-DSA-65 signature installs nothing; an earlier one says so and installs (#3404)", () => {
    for (const [since, version, code] of [
      ["0.1.140", "v0.1.139", 0],
      ["0.1.140", "v0.1.140", 1],
      ["0.1.140", "v0.2.0", 1],
      // Before that release exists no number is known, and none is guessed.
      ["", "v0.1.140", 0],
    ] as const) {
      const r = signedRig("Linux", since);
      rmSync(join(r.release, "SHA256SUMS.txt.mldsa65.sig"));
      const run = install(r, ["--version", version, "--no-service", "--no-pair"], TOOLS);
      expect([version, run.code, existsSync(BIN(r))]).toEqual([version, code, code === 0]);
      expect(`${run.out}${run.err}`).toContain(
        code === 0
          ? "this release carries no SHA256SUMS.txt.mldsa65.sig; its Ed25519 signature was checked"
          : `${version} is signed, but no SHA256SUMS.txt.mldsa65.sig came with it; nothing was installed`,
      );
    }
  });

  test("with no such tool, the host an earlier run installed checks it, and the download does not", () => {
    const r = signedRig();
    hide(r, "openssl", "python3", "perl");
    mkdirSync(dirname(BIN(r)), { recursive: true });
    const good = join(r.root, "good");
    write(r.root, signedFiles("good", sumsOf(r), SECRET));
    const installed = [
      `if [ "$1" = --help ]; then echo "verify-release <SHA256SUMS.txt> <SHA256SUMS.txt.sig> <SHA256SUMS.txt.mldsa65.sig>"; fi`,
      `if [ "$1" = verify-release ]; then echo "installed-host verify-release" >> "${r.log}"; cmp -s "$3" "${good}.sig" && cmp -s "$4" "${good}.mldsa65.sig"; exit; fi`,
    ].join("\n");
    stub(dirname(BIN(r)), "doriface-host", installed);
    const run = install(r, ["--version", "v0.1.63", "--no-service", "--no-pair"]);
    expect(run.code).toBe(0);
    // For each algorithm: the self-test pair it must refuse, then the release.
    expect(run.calls.filter((call) => call === "installed-host verify-release")).toHaveLength(4);
    expect(ranDownload(run.calls)).toBe(false);
  });

  test("an installed host from before ML-DSA is passed over: it cannot check both signatures", () => {
    const r = signedRig();
    hide(r, "openssl", "python3", "perl");
    mkdirSync(dirname(BIN(r)), { recursive: true });
    stub(
      dirname(BIN(r)),
      "doriface-host",
      `if [ "$1" = --help ]; then echo "verify-release <SHA256SUMS.txt> <SHA256SUMS.txt.sig>"; fi`,
    );
    const run = install(r, ["--version", "v0.1.140", "--no-service", "--no-pair"]);
    expect(run.code).toBe(1);
    expect(run.err).toContain("no tool here can check SHA256SUMS.txt's signatures");
  });

  test("a tool that accepts any signature is passed over, so a bad signature still installs nothing", () => {
    const r = signedRig();
    writeFileSync(join(r.release, "SHA256SUMS.txt.sig"), `${Buffer.alloc(64, 1).toString("base64")}\n`);
    hide(r, "openssl");
    stub(r.stubs, "python3", "exit 0");
    const run = install(r, ["--version", "v0.1.63", "--no-service", "--no-pair"], TOOLS);
    expect(run.code).toBe(1);
    expect(run.err).toContain("SHA256SUMS.txt is not signed by a Doriterm release key; nothing was installed");
    expect(existsSync(BIN(r))).toBe(false);
  });

  test("an empty signature file for a signed release installs nothing and runs nothing it downloaded", () => {
    const r = signedRig();
    writeFileSync(join(r.release, "SHA256SUMS.txt.sig"), "");
    const run = install(r, ["--version", "v0.1.63", "--no-service", "--no-pair"], TOOLS);
    expect(run.code).toBe(1);
    expect(run.err).toContain("SHA256SUMS.txt is not signed by a Doriterm release key; nothing was installed");
    expect(ranDownload(run.calls)).toBe(false);
    expect(existsSync(BIN(r))).toBe(false);
  });

  test("a tool that passes the self-test but fails on the release's own check installs nothing", () => {
    const r = signedRig();
    hide(r, "openssl");
    // The real python3 for the self-test pair; an error for anything else, as a crash midway would be.
    const real = Bun.which("python3") ?? "/usr/bin/python3";
    stub(r.stubs, "python3", `case "$2" in *self-test*) exec "${real}" "$@" ;; *) exit 3 ;; esac`);
    const run = install(r, ["--version", "v0.1.63", "--no-service", "--no-pair"], TOOLS);
    expect(run.code).toBe(1);
    expect(run.err).toContain("SHA256SUMS.txt is not signed by a Doriterm release key; nothing was installed");
    expect(ranDownload(run.calls)).toBe(false);
    expect(existsSync(BIN(r))).toBe(false);
  });

  test("where no tool can check the signature, one line says so and nothing is installed or run", () => {
    const r = signedRig();
    hide(r, "openssl", "python3", "perl");
    const run = install(r, ["--version", "v0.1.63", "--no-service", "--no-pair"]);
    expect(run.code).toBe(1);
    expect(run.err.trim().split("\n")).toEqual([
      "Doriterm: no tool here can check SHA256SUMS.txt's signatures: install python3, perl or openssl 3.5; nothing was installed",
    ]);
    expect(ranDownload(run.calls)).toBe(false);
    expect(existsSync(BIN(r))).toBe(false);
  });

  test("a Mac without the developer tools never starts Apple's python3 stand-in", () => {
    const r = signedRig("Darwin");
    hide(r, "openssl", "xcode-select");
    stub(r.stubs, "python3", `echo "python3 $*" >> "${r.log}"; exit 1`);
    const run = install(r, ["--version", "v0.1.63", "--no-service", "--no-pair"], TOOLS);
    expect(run.code).toBe(0);
    expect(run.calls.some((call) => call.startsWith("python3"))).toBe(false);
  });

  test("the latest release from the default base installs nothing without its signature", () => {
    const r = rig("Linux");
    const releases = join(r.root, "releases");
    mkdirSync(join(releases, "latest"), { recursive: true });
    Bun.spawnSync(["ln", "-s", r.release, join(releases, "latest", "download")]);
    const env = { HOME: r.home, PATH: [r.stubs, "/usr/bin", "/bin"].join(":"), TMPDIR: r.root };
    const run = Bun.spawnSync(["/bin/sh", SCRIPT, "--no-service", "--no-pair"], {
      env: { ...env, DORIFACE_GITHUB_RELEASES: `file://${releases}` },
      stdout: "pipe",
      stderr: "pipe",
    });
    expect(run.exitCode).toBe(1);
    expect(run.stderr.toString()).toContain(
      "the latest release is signed, but no SHA256SUMS.txt.sig came with it; nothing was installed",
    );
    expect(existsSync(BIN(r))).toBe(false);
  });
});
