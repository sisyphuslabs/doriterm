#!/usr/bin/env bun
/**
 * Moves the Doriterm cask (Casks/doriterm.rb in code-yeongyu/homebrew-tap) to a published release: its version and the
 * sha256 of each architecture's DMG, and the hint to reopen a running Doriterm (#3360). release.yml's homebrew job runs it
 * once the release is public.
 *
 * Each sha256 comes from the release's SHA256SUMS.txt and must equal GitHub's own digest of that asset, so the cask
 * names the bytes the release serves. It refuses a prerelease (the cask follows stable), a missing or malformed entry,
 * and a cask whose version, sha256 or url stanza is not in the shape it expects, rather than write a cask brew cannot
 * use. A cask already at a newer version is left alone: a later release moved it first. A cask already at this
 * version is left alone when its hashes match and refused when they differ, since a published release never changes.
 *
 * Usage: bun .github/scripts/homebrew-cask.ts --version <X.Y.Z> --sums <SHA256SUMS.txt> --assets <assets.json>
 *          --cask <doriterm.rb>
 * assets.json is `gh release view <tag> --json assets --jq '[.assets[] | {name, digest}]'`.
 * Writes changed=true|false to $GITHUB_OUTPUT when it is set. With --verify it writes nothing and fails unless the cask, read
 * back from the tap after the push, already names this release's bytes (or a newer release moved it since).
 */
import { appendFileSync } from "node:fs";

const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/;
const SHA256 = /^[0-9a-f]{64}$/;
/** The cask's own names for the two DMGs, as the release names them: Doriterm-<version>-<arch>.dmg. */
export const ARCHES = { arm: "arm64", intel: "x64" } as const;

export interface Asset {
  readonly name: string;
  readonly digest: string | null;
}

export type CaskResult =
  | { readonly changed: true; readonly text: string; readonly from: string }
  | { readonly changed: false; readonly reason: string };

export const dmgName = (version: string, arch: string): string => `Doriterm-${version}-${arch}.dmg`;

function compare(a: string, b: string): number {
  const left = SEMVER.exec(a);
  const right = SEMVER.exec(b);
  if (left === null || right === null) throw new Error(`cannot compare versions ${a} and ${b}`);
  for (let i = 1; i <= 3; i++) {
    const difference = Number(left[i]) - Number(right[i]);
    if (difference !== 0) return difference;
  }
  return 0;
}

/** `<sha256>  <name>` lines, as sha256sum writes them; any other line is an error. */
export function parseSums(text: string): Map<string, string> {
  const sums = new Map<string, string>();
  for (const line of text.split("\n")) {
    if (line.trim() === "") continue;
    const match = /^([0-9a-f]{64}) [ *](\S+)$/.exec(line);
    if (match === null) throw new Error(`SHA256SUMS.txt has a malformed line: ${line}`);
    sums.set(match[2] ?? "", match[1] ?? "");
  }
  return sums;
}

/** The sha256 of each architecture's DMG, from SHA256SUMS.txt, checked against GitHub's digest of the same asset. */
export function releaseHashes(
  version: string,
  sums: Map<string, string>,
  assets: readonly Asset[],
): Record<keyof typeof ARCHES, string> {
  const hashes = { arm: "", intel: "" };
  for (const cask of Object.keys(ARCHES) as (keyof typeof ARCHES)[]) {
    const name = dmgName(version, ARCHES[cask]);
    const listed = sums.get(name);
    if (listed === undefined) throw new Error(`SHA256SUMS.txt does not list ${name}`);
    const asset = assets.find((candidate) => candidate.name === name);
    if (asset === undefined) throw new Error(`the release has no asset named ${name}`);
    if (asset.digest !== `sha256:${listed}`) {
      throw new Error(`${name}: SHA256SUMS.txt says ${listed}, GitHub's digest is ${asset.digest ?? "missing"}`);
    }
    hashes[cask] = listed;
  }
  return hashes;
}

/** The one match of a stanza in the cask, or an error naming it. */
function only(text: string, pattern: RegExp, stanza: string): RegExpExecArray {
  const matches = [...text.matchAll(new RegExp(pattern.source, `${pattern.flags.replace("g", "")}g`))];
  if (matches.length !== 1) throw new Error(`the cask has ${matches.length} ${stanza} stanzas; expected exactly one`);
  return matches[0] as RegExpExecArray;
}

const VERSION_STANZA = /^(\s*version ")([^"]+)(")$/m;
const SHA_STANZA = /^(\s*sha256 arm:\s+")([0-9a-f]{64})(",\s*\n\s*intel:\s+")([0-9a-f]{64})(")$/m;
/** The release DMG for the cask's own version and architecture, so a new version and its sha256 are all that change. */
const URL_STANZA = new RegExp(
  String.raw`^\s*url "https://github\.com/sisyphuslabs/doriterm/releases/download/` +
    String.raw`v#\{version\}/Doriterm-#\{version\}-#\{arch\}\.dmg"$`,
  "m",
);

/**
 * What brew prints after an install or an upgrade. brew replaces the app on the disk and never quits it, so open terminals
 * stay, and so does the old version (#3360).
 */
const CAVEATS = `  caveats "If Doriterm is open, quit and reopen it to start the new version."`;

/** The cask with CAVEATS as its last stanza; one that has caveats already keeps them. */
function withCaveats(text: string): string {
  if (/^\s*caveats\b/m.test(text)) return text;
  if (!text.endsWith("\nend\n")) throw new Error("the cask does not end with its block's end");
  return `${text.slice(0, -"end\n".length)}\n${CAVEATS}\nend\n`;
}

/** The cask moved to `version` with `hashes`, or why it stays as it is. */
export function bumpCask(text: string, version: string, hashes: Record<keyof typeof ARCHES, string>): CaskResult {
  if (!SEMVER.test(version)) throw new Error(`${version} is not a stable X.Y.Z version; the cask follows stable only`);
  for (const hash of Object.values(hashes)) if (!SHA256.test(hash)) throw new Error(`${hash} is not a sha256`);
  only(text, URL_STANZA, "url (the release DMG for #{version} and #{arch})");
  const versionMatch = only(text, VERSION_STANZA, "version");
  const shaMatch = only(text, SHA_STANZA, "sha256 arm:/intel:");
  const current = versionMatch[2] ?? "";
  if (!SEMVER.test(current)) throw new Error(`the cask's version "${current}" is not X.Y.Z`);

  const order = compare(version, current);
  if (order < 0) return { changed: false, reason: `the cask is already at ${current}, newer than ${version}` };
  if (order === 0) {
    if (shaMatch[2] === hashes.arm && shaMatch[4] === hashes.intel) {
      return { changed: false, reason: `the cask is already at ${version}` };
    }
    throw new Error(`the cask is at ${version} with other sha256 values than the release; a release never changes`);
  }

  const next = text
    .replace(VERSION_STANZA, (_, head: string, _old: string, tail: string) => `${head}${version}${tail}`)
    .replace(
      SHA_STANZA,
      (_, a: string, _arm: string, between: string, _intel: string, tail: string) =>
        `${a}${hashes.arm}${between}${hashes.intel}${tail}`,
    );
  return { changed: true, text: withCaveats(next), from: current };
}

function argument(name: string): string {
  const index = Bun.argv.indexOf(`--${name}`);
  const value = index === -1 ? undefined : Bun.argv[index + 1];
  if (value === undefined || value === "") throw new Error(`missing --${name}`);
  return value;
}

async function main(): Promise<void> {
  const version = argument("version").replace(/^v/, "");
  const sums = parseSums(await Bun.file(argument("sums")).text());
  const assets = (await Bun.file(argument("assets")).json()) as Asset[];
  const caskPath = argument("cask");
  const cask = Bun.file(caskPath);
  if (!(await cask.exists())) throw new Error(`${caskPath} does not exist; the tap has no Doriterm cask to move`);
  const result = bumpCask(await cask.text(), version, releaseHashes(version, sums, assets));
  if (Bun.argv.includes("--verify")) {
    if (result.changed) throw new Error(`the tap still serves ${result.from}, not ${version}: the cask is NOT updated`);
    console.log(`read back from the tap: ${result.reason}`);
    return;
  }
  if (result.changed) {
    await Bun.write(caskPath, result.text);
    console.log(`moved the cask from ${result.from} to ${version}`);
  } else {
    console.log(`::notice title=Homebrew cask::${result.reason}; nothing to push`);
  }
  const output = process.env["GITHUB_OUTPUT"];
  if (output !== undefined && output !== "") appendFileSync(output, `changed=${String(result.changed)}\n`);
}

if (import.meta.main) {
  try {
    await main();
  } catch (error) {
    console.error(`::error title=Homebrew cask::${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}
