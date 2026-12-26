import { afterEach, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// v0.1.16 shipped doriface-host-mac-arm64 with only the ad-hoc signature bun build --compile leaves, so Gatekeeper
// rejected it (#1992): the release signed and notarized the app and the dmg, and copied the standalone host as built.

type Step = {
  name?: string;
  if?: string;
  run?: string;
  uses?: string;
  env?: Record<string, string>;
  with?: Record<string, unknown>;
  "working-directory"?: string;
};
type Job = {
  "runs-on"?: string;
  needs?: string[];
  env?: Record<string, string>;
  outputs?: Record<string, string>;
  steps: Step[];
  strategy?: { matrix?: { include?: Array<{ os?: string; arch?: string; files?: string }>; arch?: string[] } };
};
type Workflow = { jobs: Record<string, Job> };

const ROOT = join(import.meta.dir, "..", "..");
const SCRIPTS = join(ROOT, ".github", "scripts");
const release = Bun.YAML.parse(readFileSync(join(ROOT, ".github", "workflows", "release.yml"), "utf8")) as Workflow;

function must<T>(value: T | undefined, what: string): T {
  if (value === undefined) throw new Error(`release.yml has no ${what}`);
  return value;
}

const HOST = "${{ runner.temp }}/out/doriface-host-mac-${{ matrix.arch }}";
const stepIndex = (job: Job, predicate: (step: Step) => boolean): number => job.steps.findIndex(predicate);
const SIGNING = /secrets\.(CSC_|APPLE_API_)/;

// #3832: the Mac builds with no key and hands each architecture's inputs to a sign-mac job of its own on a GitHub-hosted
// Mac. #3846: one Apple silicon build makes both architectures' inputs; only the host differs between them.
const BUILD = "desktop-mac";
const pairs = [
  ["sign-mac-arm64", "arm64", "macos-15"],
  ["sign-mac-x64", "x64", "macos-15"],
] as const;

test("one Mac build holds no signing key and hands both architectures' unsigned inputs over by sha256", () => {
  const build = must(release.jobs[BUILD], BUILD);
  expect(JSON.stringify(build)).not.toMatch(SIGNING);
  expect(build.strategy?.matrix?.include?.map((row) => [row.os, row.arch])).toEqual([["mac", "arm64"]]);
  expect(build.env?.["HOSTS"]).toBe("mac-arm64 mac-x64");
  expect(build.outputs).toEqual({
    "sha256-arm64": "${{ steps.unsigned.outputs.sha256_arm64 }}",
    "sha256-x64": "${{ steps.unsigned.outputs.sha256_x64 }}",
  });
  const compile = must(
    build.steps.find((step) => step.name === "Build the web client, the app and the host"),
    "build step",
  );
  expect(compile.run).toContain("bun run build:host $HOSTS");
  const hand = must(
    build.steps.find((step) => step.name === "Hand the unsigned inputs to the sign-mac jobs"),
    "hand-over",
  );
  expect(hand.run).toContain("for host in $HOSTS; do");
  expect(hand.run).toContain('"apps/desktop/dist/host/$host" apps/desktop/dist/native');
  expect(hand.run).toContain('echo "sha256_$arch=$(shasum -a 256');
  const uploads = build.steps
    .filter((step) => step.uses?.startsWith("actions/upload-artifact") && step.if === "matrix.os == 'mac'")
    .map((step) => [step.with?.["name"], step.with?.["path"]]);
  expect(uploads).toEqual([
    ["unsigned-mac-arm64", "${{ runner.temp }}/unsigned/arm64/inputs.tar"],
    ["unsigned-mac-x64", "${{ runner.temp }}/unsigned/x64/inputs.tar"],
  ]);
  // The Mac packages nothing: electron-builder runs only on the signing Mac.
  const pack = build.steps.find((step) => step.run?.includes("electron-builder"));
  expect(pack?.if).toBe("matrix.os != 'mac'");
  // No Intel runner builds or signs anything any more; the x64 smoke alone runs on one (#4721).
  const intel = Object.entries(release.jobs).filter(([, job]) => JSON.stringify(job).includes("macos-15-intel"));
  expect(intel.map(([id]) => id)).toEqual(["smoke-mac-x64"]);
});

for (const [signId, arch, runner] of pairs) {
  test(`${arch}: the sign job starts as soon as the Mac build is done, on GitHub's ${runner}, and refuses other bytes`, () => {
    const sign = must(release.jobs[signId], signId);
    expect([sign["runs-on"], sign.needs, sign.strategy?.matrix?.arch]).toEqual([runner, ["version", BUILD], [arch]]);
    expect(sign.env?.["HANDED"]).toBe(`\${{ needs.${BUILD}.outputs.sha256-${arch} }}`);
    const check = stepIndex(sign, (step) => step.name === "The inputs the build job made, byte for byte");
    expect(sign.steps[check]?.run).toContain(
      'echo "$HANDED  $RUNNER_TEMP/unsigned/inputs.tar" | shasum -a 256 --check',
    );
    const firstKey = stepIndex(
      sign,
      (step) => JSON.stringify(step).includes("secrets.") && step.name !== "The macOS signing secrets are set",
    );
    expect(check).toBeLessThan(firstKey);
    // Only electron-builder's own dependencies, at the lockfile's versions, with no install scripts.
    const installs = sign.steps.filter((step) => step.run?.includes("bun install"));
    expect(installs.map((step) => step.run)).toEqual([
      "bun install --frozen-lockfile --ignore-scripts --filter @doriface/desktop",
    ]);
  });
}

test("the sign jobs share one list of steps, so the two architectures cannot drift apart", () => {
  const [arm, intel] = pairs.map(([signId]) => must(release.jobs[signId], signId).steps);
  expect(JSON.stringify(arm)).toBe(JSON.stringify(intel));
});

test("a mac sign job uploads only the dmg and zip electron-builder signs, the update feed and the standalone host", () => {
  const sign = must(release.jobs["sign-mac-arm64"], "sign-mac-arm64");
  const collect = must(
    sign.steps.find((step) => step.name === "Collect dmg zip and the update feed"),
    "collect step",
  );
  expect(collect.run).toContain("for ext in dmg zip; do");
  const upload = sign.steps.find((step) => step.uses?.startsWith("actions/upload-artifact"));
  expect(upload?.with?.["name"]).toBe("desktop-mac-${{ matrix.arch }}");
  const copied = sign.steps.find((step) => step.name === "The inputs the build job made, byte for byte");
  expect(copied?.run).toContain('"$RUNNER_TEMP/out/doriface-host-mac-${{ matrix.arch }}"');
});

test("the standalone host is signed before electron-builder, notarized beside the app, and assessed before it is collected", () => {
  const desktop = must(release.jobs["sign-mac-arm64"], "sign-mac-arm64");
  const sign = stepIndex(desktop, (step) => step.run?.includes("macos-sign-binary.sh") ?? false);
  const pack = stepIndex(desktop, (step) => step.run?.includes("electron-builder") ?? false);
  const assess = stepIndex(desktop, (step) => step.run?.includes("macos-assess-binary.sh") ?? false);
  const upload = stepIndex(desktop, (step) => step.uses?.startsWith("actions/upload-artifact") ?? false);
  expect({ sign: sign >= 0, assess: assess >= 0 }).toEqual({ sign: true, assess: true });
  // Both sign from a keychain of their own and change the search list, so they never overlap.
  expect(sign).toBeLessThan(pack);
  expect(pack).toBeLessThan(assess);
  expect(assess).toBeLessThan(upload);

  const signStep = must(desktop.steps[sign], "signing step");
  expect(signStep.env?.["HOST"]).toBe(HOST);
  expect(signStep.run).toContain(
    'bash .github/scripts/macos-sign-binary.sh "$HOST" apps/desktop/build/entitlements.host.mac.plist',
  );
  // The cross-compiled x64 host first runs here, so the signed host must report this release's version (#3846).
  expect(signStep.run).toContain('reported=$("$HOST" --version)');
  expect(signStep.run).toContain('if [ "$reported" != "doriface-host $VERSION" ]; then');
  const packStep = must(desktop.steps[pack], "package step");
  expect(packStep.env?.["HOST"]).toBe(HOST);
  // Submitted in the background before electron-builder starts, and waited for after the dmg's notarization.
  const notarize = packStep.run?.indexOf('macos-notarize.sh "$HOST"') ?? -1;
  expect(notarize).toBeGreaterThanOrEqual(0);
  expect(notarize).toBeLessThan(packStep.run?.indexOf("bun x electron-builder") ?? -1);
  expect(packStep.run).toContain('wait "$host_notarize" || status=$?');
  // The notary key is written before signing and forgotten after it.
  const keyWritten = stepIndex(desktop, (step) => step.name === "App Store Connect API key");
  const keyForgotten = stepIndex(desktop, (step) => step.name === "Forget the App Store Connect API key");
  expect(keyWritten).toBeLessThan(sign);
  expect(pack).toBeLessThan(keyForgotten);

  const assessStep = must(desktop.steps[assess], "assessment step");
  expect(assessStep.run).toContain('macos-assess-binary.sh "$RUNNER_TEMP/out/doriface-host-mac-${{ matrix.arch }}"');
});

test("the draft takes the signed Macs, never their unsigned inputs or the source maps", () => {
  const draft = must(release.jobs["release"], "release job");
  expect(draft.needs).toEqual(["version", "desktop", "sign-mac-arm64", "sign-mac-x64", "web"]);
  const download = draft.steps.find((step) => step.uses?.startsWith("actions/download-artifact"));
  expect(download?.with?.["pattern"]).toBe("{desktop-*,web}");
});

test("the mac smoke starts once arm64 is signed and assesses the signed artifact's standalone host", () => {
  const smoke = must(release.jobs["smoke-mac"], "smoke-mac job");
  expect(smoke.needs).toEqual(["version", "sign-mac-arm64"]);
  const download = smoke.steps.find((step) => step.uses?.startsWith("actions/download-artifact"));
  expect(download?.with?.["name"]).toBe("desktop-mac-arm64");
  const record = smoke.steps.find((step) => step.run?.includes("smoked/mac-arm64.txt"));
  expect(record?.run).toContain('shasum -a 256 -- "$zip" "$dmg" "$host"');
  expect(record?.run).toContain("host=doriface-host-mac-arm64");
  const assess = smoke.steps.find((step) => step.run?.includes("macos-assess-binary.sh"));
  expect(assess?.run).toContain('macos-assess-binary.sh" doriface-host-mac-arm64');
});

// #3846: the smokes test the artifacts as soon as each is ready, and the draft's checksums must list those very bytes.
test("every smoke records the sha256 it tested, and attach-bench refuses a draft that lists other bytes", () => {
  const smokes = {
    "smoke-linux": ["version", "desktop"],
    "smoke-mac": ["version", "sign-mac-arm64"],
    "smoke-mac-x64": ["version", "sign-mac-x64"],
    "smoke-windows": ["version", "desktop"],
  };
  for (const [id, needs] of Object.entries(smokes)) {
    const smoke = must(release.jobs[id], id);
    expect(smoke.needs).toEqual(needs);
    const text = JSON.stringify(smoke.steps);
    expect(text).not.toContain("gh release download");
    const upload = smoke.steps.find((step) => String(step.with?.["name"] ?? "").startsWith("smoked-"));
    expect(upload?.uses).toStartWith("actions/upload-artifact");
  }
  const attach = must(release.jobs["attach-bench"], "attach-bench");
  expect(attach.needs).toEqual(["version", "release", "render-bench", ...Object.keys(smokes)]);
  // A red smoke keeps the release a draft: neither the signature nor Publish comes without every one of them.
  for (const id of ["sign", "publish", "mirror-staging"])
    expect(must(release.jobs[id], id).needs).toEqual(expect.arrayContaining(Object.keys(smokes)));
  const check = stepIndex(attach, (step) => step.name === "The draft's checksums list exactly what the smokes tested");
  const upload = stepIndex(attach, (step) => step.run?.includes("gh release upload") ?? false);
  expect(check).toBeGreaterThanOrEqual(0);
  expect(check).toBeLessThan(upload);
  expect(attach.steps[check]?.run).toContain('grep -qxF "$sum  $name" "$RUNNER_TEMP/SHA256SUMS.draft.txt"');
  for (const name of [
    "x86_64.AppImage",
    "x64-setup.exe",
    "arm64-setup.exe",
    "arm64-mac.zip",
    "arm64.dmg",
    "doriface-host-mac-arm64",
    "x64-mac.zip",
    "x64.dmg",
    "doriface-host-mac-x64",
  ])
    expect(attach.steps[check]?.run).toContain(name);
});

test("the host is signed under the hardened runtime with entitlements that let bun JIT", () => {
  const plist = readFileSync(join(ROOT, "apps", "desktop", "build", "entitlements.host.mac.plist"), "utf8");
  expect(plist).toMatch(/<key>com\.apple\.security\.cs\.allow-jit<\/key>\s*<true\/>/);
  expect(plist).not.toContain("com.apple.security.app-sandbox");
  const sign = readFileSync(join(SCRIPTS, "macos-sign-binary.sh"), "utf8");
  expect(sign).toMatch(/codesign --force --timestamp --options runtime --entitlements "\$entitlements"/);
});

// macos-assess-binary.sh against stand-ins for codesign and spctl. The spctl stand-in behaves as the real one does on a
// bare binary: the execute type rejects it as "not an app" whatever its signature, only the install type assesses it.

const NOTARIZED = [
  "Executable=/tmp/doriface-host",
  "Identifier=doriface-host",
  "Format=Mach-O thin (arm64)",
  "CodeDirectory v=20500 size=1 flags=0x10000(runtime) hashes=1+7 location=embedded",
  "Authority=Developer ID Application: Example (ABCDE12345)",
  "Authority=Developer ID Certification Authority",
  "Authority=Apple Root CA",
].join("\n");
// What bun build --compile leaves on the binary.
const ADHOC = [
  "Executable=/tmp/doriface-host",
  "CodeDirectory v=20400 size=1 flags=0x20002(adhoc,linker-signed) hashes=1+0 location=embedded",
  "Signature=adhoc",
].join("\n");
const NO_RUNTIME = NOTARIZED.replace("flags=0x10000(runtime)", "flags=0x0(none)");

const STUBS: Record<string, string> = {
  codesign: `#!/bin/sh
case "$1" in
  --verify) exit 0 ;;
  -dvv) cat "$STUB_DIR/details" >&2; exit 0 ;;
esac
exit 2
`,
  spctl: `#!/bin/sh
n=$(($(cat "$STUB_DIR/spctl-calls" 2>/dev/null || echo 0) + 1))
echo "$n" > "$STUB_DIR/spctl-calls"
for last in "$@"; do :; done
case " $* " in
  *" --type install "* | *" -t install "*) ;;
  *) echo "$last: rejected (the code is valid but does not seem to be an app)" >&2; exit 3 ;;
esac
if [ "$n" -ge "$STUB_ACCEPT_AT" ]; then
  printf '%s: accepted\\nsource=Notarized Developer ID\\n' "$last" >&2
  exit 0
fi
printf '%s: rejected\\nsource=Unnotarized Developer ID\\n' "$last" >&2
exit 3
`,
  // The retry waits are not what is under test.
  sleep: "#!/bin/sh\nexit 0\n",
};

let dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  dirs = [];
});

function runAssessment(details: string, acceptAt: number): { code: number; output: string; spctlCalls: number } {
  const dir = mkdtempSync(join(tmpdir(), "macos-assess-"));
  dirs.push(dir);
  const bin = join(dir, "bin");
  mkdirSync(bin);
  for (const [name, script] of Object.entries(STUBS)) {
    writeFileSync(join(bin, name), script);
    chmodSync(join(bin, name), 0o755);
  }
  writeFileSync(join(dir, "details"), details);
  writeFileSync(join(dir, "doriface-host"), "binary");
  const result = Bun.spawnSync(["bash", join(SCRIPTS, "macos-assess-binary.sh"), join(dir, "doriface-host")], {
    env: { PATH: `${bin}:${process.env["PATH"] ?? ""}`, STUB_DIR: dir, STUB_ACCEPT_AT: String(acceptAt) },
    stdout: "pipe",
    stderr: "pipe",
  });
  const calls = join(dir, "spctl-calls");
  if (result.exitCode === null) throw new Error(`Child process terminated by ${result.signalCode}`);
  return {
    code: result.exitCode,
    output: result.stdout.toString() + result.stderr.toString(),
    spctlCalls: existsSync(calls) ? Number(readFileSync(calls, "utf8").trim()) : 0,
  };
}

test("a notarized Developer ID binary under the hardened runtime passes", () => {
  const result = runAssessment(NOTARIZED, 1);
  expect({ code: result.code, spctlCalls: result.spctlCalls }).toEqual({ code: 0, spctlCalls: 1 });
});

test("Gatekeeper's online lookup that lags notarization is retried", () => {
  const result = runAssessment(NOTARIZED, 3);
  expect({ code: result.code, spctlCalls: result.spctlCalls }).toEqual({ code: 0, spctlCalls: 3 });
});

test("an unnotarized binary fails after the bounded retries", () => {
  const result = runAssessment(NOTARIZED, Number.MAX_SAFE_INTEGER);
  expect({ code: result.code, spctlCalls: result.spctlCalls }).toEqual({ code: 1, spctlCalls: 10 });
  expect(result.output).toContain("::error title=Gatekeeper::");
});

test("the ad-hoc signature bun leaves fails before Gatekeeper is asked", () => {
  const result = runAssessment(ADHOC, 1);
  expect({ code: result.code, spctlCalls: result.spctlCalls }).toEqual({ code: 1, spctlCalls: 0 });
});

test("a Developer ID signature without the hardened runtime fails", () => {
  const result = runAssessment(NO_RUNTIME, 1);
  expect({ code: result.code, spctlCalls: result.spctlCalls }).toEqual({ code: 1, spctlCalls: 0 });
});
