import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Asset, bumpCask, dmgName, parseSums, releaseHashes } from "../../.github/scripts/homebrew-cask.ts";

// The cask in code-yeongyu/homebrew-tap (#3360), at the version it was reviewed at.
const CASK = `cask "doriterm" do
  arch arm: "arm64", intel: "x64"

  version "0.1.113"
  sha256 arm:   "${"a".repeat(64)}",
         intel: "${"b".repeat(64)}"

  url "https://github.com/sisyphuslabs/doriterm/releases/download/v#{version}/Doriterm-#{version}-#{arch}.dmg"
  name "Doriterm"
  desc "Terminal for the shells and coding agents on all your machines"
  homepage "https://doriterm.com/"

  livecheck do
    url :url
    strategy :github_latest
  end

  auto_updates true
  depends_on macos: :ventura

  app "Doriterm.app"

  zap trash: [
    "~/Library/Application Support/doriface",
    "~/Library/Preferences/dev.omo.doriface.plist",
  ]
end
`;

/** The same cask once a release has put its hint into it. */
const HINTED = CASK.replace(
  /end\n$/,
  `
  caveats "If Doriterm is open, quit and reopen it to start the new version."
end
`,
);

const ARM = "c".repeat(64);
const INTEL = "d".repeat(64);

function sumsFor(version: string, arm = ARM, intel = INTEL): string {
  return [
    `${"e".repeat(64)}  Doriterm-${version}-arm64-mac.zip`,
    `${arm}  ${dmgName(version, "arm64")}`,
    `${intel}  ${dmgName(version, "x64")}`,
    "",
  ].join("\n");
}

function assetsFor(version: string, arm = ARM, intel = INTEL): Asset[] {
  return [
    { name: dmgName(version, "arm64"), digest: `sha256:${arm}` },
    { name: dmgName(version, "x64"), digest: `sha256:${intel}` },
    { name: "SHA256SUMS.txt", digest: `sha256:${"f".repeat(64)}` },
  ];
}

test("a newer release moves the version and both sha256 values and nothing else", () => {
  const result = bumpCask(HINTED, "0.1.114", { arm: ARM, intel: INTEL });
  if (!result.changed) throw new Error(result.reason);
  expect(result.from).toBe("0.1.113");
  expect(result.text).toContain(`  version "0.1.114"\n`);
  expect(result.text).toContain(`  sha256 arm:   "${ARM}",\n         intel: "${INTEL}"\n`);
  const changed = result.text.split("\n").filter((line, index) => line !== HINTED.split("\n")[index]);
  expect(changed).toEqual([`  version "0.1.114"`, `  sha256 arm:   "${ARM}",`, `         intel: "${INTEL}"`]);
});

const moved = (cask: string): string => {
  const result = bumpCask(cask, "0.1.114", { arm: ARM, intel: INTEL });
  if (!result.changed) throw new Error(result.reason);
  return result.text;
};

test("a cask without the hint to reopen Doriterm gets it with the next release, and other caveats stay", () => {
  expect(moved(CASK)).toBe(moved(HINTED));
  const other = HINTED.replace("If Doriterm is open", "When Doriterm is open");
  expect(moved(other)).toContain(`  caveats "When Doriterm is open`);
  expect(moved(other).match(/caveats/g)).toHaveLength(1);
});

test("the same release with the same hashes leaves the cask alone", () => {
  const result = bumpCask(CASK, "0.1.113", { arm: "a".repeat(64), intel: "b".repeat(64) });
  expect(result).toEqual({ changed: false, reason: "the cask is already at 0.1.113" });
});

test("the same release with other hashes is refused, since a published release never changes", () => {
  expect(() => bumpCask(CASK, "0.1.113", { arm: ARM, intel: INTEL })).toThrow("a release never changes");
});

test("an older release leaves a cask that a later release already moved", () => {
  const result = bumpCask(CASK, "0.1.112", { arm: ARM, intel: INTEL });
  expect(result).toEqual({ changed: false, reason: "the cask is already at 0.1.113, newer than 0.1.112" });
});

test("versions compare as numbers, not text", () => {
  const result = bumpCask(CASK.replace('"0.1.113"', '"0.1.99"'), "0.1.100", { arm: ARM, intel: INTEL });
  expect(result.changed).toBe(true);
});

test("a prerelease never moves the cask", () => {
  expect(() => bumpCask(CASK, "0.2.0-rc.1", { arm: ARM, intel: INTEL })).toThrow("stable X.Y.Z");
});

test("a cask in another shape is refused rather than half rewritten", () => {
  const hashes = { arm: ARM, intel: INTEL };
  expect(() => bumpCask(CASK.replace(/^\s*sha256 arm:[\s\S]*?\n\n/m, "\n"), "0.1.114", hashes)).toThrow(
    "0 sha256 arm:/intel: stanzas",
  );
  expect(() => bumpCask(CASK.replace("#{arch}.dmg", "#{arch}.zip"), "0.1.114", hashes)).toThrow("url");
  expect(() => bumpCask(CASK.replace("  name ", '  version "1.0.0"\n  name '), "0.1.114", hashes)).toThrow(
    "2 version stanzas",
  );
});

test("each sha256 comes from SHA256SUMS.txt and must match GitHub's digest of that DMG", () => {
  const version = "0.1.114";
  expect(releaseHashes(version, parseSums(sumsFor(version)), assetsFor(version))).toEqual({ arm: ARM, intel: INTEL });
  expect(() => releaseHashes(version, parseSums(sumsFor(version)), assetsFor(version, ARM, "0".repeat(64)))).toThrow(
    "GitHub's digest is sha256:0000",
  );
  const noIntel = sumsFor(version)
    .split("\n")
    .filter((line) => !line.endsWith("x64.dmg"))
    .join("\n");
  expect(() => releaseHashes(version, parseSums(noIntel), assetsFor(version))).toThrow(
    "SHA256SUMS.txt does not list Doriterm-0.1.114-x64.dmg",
  );
  expect(() => releaseHashes(version, parseSums(sumsFor(version)), assetsFor(version).slice(1))).toThrow(
    "no asset named Doriterm-0.1.114-arm64.dmg",
  );
});

test("a malformed SHA256SUMS.txt line is an error, not a skipped line", () => {
  expect(() => parseSums(`${ARM} Doriterm-0.1.114-arm64.dmg trailing\n`)).toThrow("malformed line");
});

let dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  dirs = [];
});

function run(
  version: string,
  cask = CASK,
  ...flags: string[]
): { code: number; cask: string; output: string; stdout: string } {
  const dir = mkdtempSync(join(tmpdir(), "homebrew-cask-"));
  dirs.push(dir);
  // The tag, as release.yml passes it, may carry its v; the release's file names never do.
  const plain = version.replace(/^v/, "");
  writeFileSync(join(dir, "SHA256SUMS.txt"), sumsFor(plain));
  writeFileSync(join(dir, "assets.json"), JSON.stringify(assetsFor(plain)));
  writeFileSync(join(dir, "doriterm.rb"), cask);
  writeFileSync(join(dir, "output"), "");
  const result = Bun.spawnSync(
    [
      process.execPath,
      join(import.meta.dir, "..", "..", ".github", "scripts", "homebrew-cask.ts"),
      "--version",
      version,
      "--sums",
      join(dir, "SHA256SUMS.txt"),
      "--assets",
      join(dir, "assets.json"),
      "--cask",
      join(dir, "doriterm.rb"),
      ...flags,
    ],
    { env: { PATH: process.env["PATH"] ?? "", GITHUB_OUTPUT: join(dir, "output") }, stdout: "pipe", stderr: "pipe" },
  );
  if (result.exitCode === null) throw new Error(`Child process terminated by ${result.signalCode}`);
  return {
    code: result.exitCode,
    cask: readFileSync(join(dir, "doriterm.rb"), "utf8"),
    output: readFileSync(join(dir, "output"), "utf8"),
    stdout: `${result.stdout.toString()}${result.stderr.toString()}`,
  };
}

test("the script rewrites the cask in place and reports changed for the push step", () => {
  const result = run("v0.1.114");
  expect(result.code).toBe(0);
  expect(result.output).toBe("changed=true\n");
  const expected = bumpCask(CASK, "0.1.114", { arm: ARM, intel: INTEL });
  expect(expected.changed && expected.text).toBe(result.cask);
});

test("the script leaves a cask that is already current and reports nothing to push", () => {
  const current = CASK.replace("a".repeat(64), ARM).replace("b".repeat(64), INTEL);
  const result = run("0.1.113", current);
  expect(result.code).toBe(0);
  expect(result.output).toBe("changed=false\n");
  expect(result.cask).toBe(current);
});

test("the script fails loudly, with the reason, when it cannot move the cask", () => {
  const result = run("0.2.0-rc.1");
  expect(result.code).toBe(1);
  expect(result.stdout).toContain("::error title=Homebrew cask::");
  expect(result.output).toBe("");
});

// The release job reads the cask back from the tap (#4653): what brew would install decides, not the push.
test("--verify passes on a cask at this release or a newer one, and writes nothing", () => {
  const current = CASK.replace("a".repeat(64), ARM).replace("b".repeat(64), INTEL);
  expect(run("0.1.113", current, "--verify")).toMatchObject({ code: 0, cask: current, output: "" });
  expect(run("0.1.112", current, "--verify")).toMatchObject({ code: 0, cask: current, output: "" });
});

test("--verify fails when the tap still serves the release before, and leaves the file alone", () => {
  const result = run("0.1.114", CASK, "--verify");
  expect(result).toMatchObject({ code: 1, cask: CASK, output: "" });
  expect(result.stdout).toContain("the cask is NOT updated");
});
