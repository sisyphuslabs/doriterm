#!/usr/bin/env bun
/**
 * Reads the NSIS layer back from a built Windows installer and compares it with the pinned toolset:
 * `bun scripts/check-nsis-installer.ts <setup.exe>`. The stub must report at least NSIS_MIN_VERSION and every plugin in
 * $PLUGINSDIR must be byte-identical to the one the pinned bundle ships (nsis7z.dll from sisyphuslabs/nsis7z, built from
 * current 7-Zip source; the rest from electron-builder's NSIS 3.13 bundle). Prints `NSIS_OK <path>` and exits 0, or one
 * `NSIS_MISMATCH ...` line per difference and exits 1. Listing and unpacking the installer needs the full 7-Zip
 * (`7z`, or the binary named by SEVEN_ZIP: 7za cannot open NSIS installers).
 */
import { createHash } from "node:crypto";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * The oldest stub the installer may carry: NSIS 3.13. A released makensis names itself "v3.13"; the pinned bundle's
 * makensis is built from the v3.13 source without a release version and names itself by build date
 * ("v28-Oct-2026.cvs"), so a source build must be at least NSIS_MIN_SOURCE_DATE.
 */
export const NSIS_MIN_VERSION: readonly [number, number] = [3, 13];
export const NSIS_MIN_SOURCE_DATE = "2026-10-28";

/** sha256 of every x86-unicode plugin the pinned bundle (electron-builder.json nsis.customNsisResources) ships. */
export const PINNED_PLUGINS: Readonly<Record<string, string>> = {
  "nsis7z.dll": "3ce5ec01cc7e3344372775ce385de8117c5476989f05060b602112f0874b5944",
  "System.dll": "1556ee1bf1cb477124e1269b534ed81653ba71994dab7903ee3782b75acc2810",
  "StdUtils.dll": "b72e9013a6204e9f01076dc38dabbf30870d44dfc66962adbf73619d4331601e",
  "SpiderBanner.dll": "996a259e53ca18b89ec36d038c40148957c978c0fd600a268497d4c92f882a93",
  "nsExec.dll": "f8e38c930554df202952e986f19ed4e209091ba29e477d89f7a20635a3878c2b",
  "WinShell.dll": "9be85b986ea66a6997dde658abe82b3147ed2a1a3dcb784bb5176f41d22815a6",
  "UAC.dll": "2f7f8fc05dc4fd0d5cda501b47e4433357e887bbfed7292c028d99c73b52dc08",
  "nsProcess.dll": "30c6c3dd3cc7fcea6e6081ce821adc7b2888542dae30bf00e881c0a105eb4d11",
  "INetC.dll": "83005624a3c515e8e4454a416693ba0fbf384ff5ea0e1471f520dfae790d4ab7",
};

/** What the checker needs to know about one installer: the stub versions in its manifest and its plugins' sha256. */
export interface InstallerFacts {
  stubVersions: readonly string[];
  plugins: Readonly<Record<string, string>>;
}

const STUB_MARKER = Buffer.from("Nullsoft Install System v", "latin1");
const STUB_VERSION = /^(\d+\.\d+|\d{2}-[A-Z][a-z]{2}-\d{4}\.cvs)/;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** The NSIS versions named by the manifests in `bytes` ("3.04", or "28-Oct-2026.cvs" for a source build). */
export function stubVersions(bytes: Buffer): string[] {
  // Scans bytes, never the whole file as a string: an installer can exceed V8's maximum string length.
  const found = new Set<string>();
  for (let at = bytes.indexOf(STUB_MARKER); at !== -1; at = bytes.indexOf(STUB_MARKER, at + STUB_MARKER.length)) {
    const start = at + STUB_MARKER.length;
    const version = STUB_VERSION.exec(bytes.subarray(start, start + 20).toString("latin1"))?.[1];
    if (version !== undefined) found.add(version);
  }
  return [...found];
}

/** A source build's date as YYYY-MM-DD, or undefined for a released version. */
const sourceDate = (version: string): string | undefined => {
  const match = /^(\d{2})-([A-Z][a-z]{2})-(\d{4})\.cvs$/.exec(version);
  if (match === null) return undefined;
  const month = MONTHS.indexOf(match[2] ?? "") + 1;
  return `${match[3] ?? ""}-${String(month).padStart(2, "0")}-${match[1] ?? ""}`;
};

const atLeast = (version: string, [major, minor]: readonly [number, number]): boolean => {
  const date = sourceDate(version);
  if (date !== undefined) return date >= NSIS_MIN_SOURCE_DATE;
  const [a = 0, b = 0] = version.split(".").map(Number);
  return a > major || (a === major && b >= minor);
};

/** The lines check-nsis-installer prints for `facts`; `ok` is whether the installer matches the pinned toolset. */
export function checkInstaller(facts: InstallerFacts, path: string): { ok: boolean; lines: string[] } {
  const lines: string[] = [];
  const minimum = NSIS_MIN_VERSION.join(".");
  if (facts.stubVersions.length === 0) lines.push(`NSIS_MISMATCH stub expected>=${minimum} found=none`);
  for (const version of facts.stubVersions)
    if (!atLeast(version, NSIS_MIN_VERSION)) lines.push(`NSIS_MISMATCH stub expected>=${minimum} found=${version}`);
  if (facts.plugins["nsis7z.dll"] === undefined) lines.push("NSIS_MISMATCH nsis7z.dll missing");
  for (const [name, sha256] of Object.entries(facts.plugins)) {
    const pinned = PINNED_PLUGINS[name];
    if (pinned === undefined) lines.push(`NSIS_MISMATCH ${name} not in the pinned bundle sha256=${sha256}`);
    else if (pinned !== sha256) lines.push(`NSIS_MISMATCH ${name} expected=${pinned} found=${sha256}`);
  }
  return lines.length === 0 ? { ok: true, lines: [`NSIS_OK ${path}`] } : { ok: false, lines };
}

/** Runs the full 7-Zip and returns what it printed. */
export async function sevenZip(args: string[]): Promise<string> {
  const proc = Bun.spawn([process.env["SEVEN_ZIP"] ?? "7z", ...args], { stdout: "pipe", stderr: "pipe" });
  const [code, stdout, stderr] = await Promise.all([
    proc.exited,
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ]);
  if (code !== 0) throw new Error(`7-Zip exited ${String(code)}: ${stderr.trim()}`);
  return stdout;
}

/** Unpacks $PLUGINSDIR's DLLs from the installer at `path` and hashes them. */
export async function readInstaller(path: string): Promise<InstallerFacts> {
  const dir = await mkdtemp(join(tmpdir(), "nsis-check-"));
  try {
    await sevenZip(["e", "-y", `-o${dir}`, path, "$PLUGINSDIR/*.dll"]);
    const names = await readdir(dir);
    const hashes = await Promise.all(
      names.map(async (name) =>
        createHash("sha256")
          .update(await readFile(join(dir, name)))
          .digest("hex"),
      ),
    );
    const plugins = Object.fromEntries(names.map((name, index) => [name, hashes[index] ?? ""]));
    return { stubVersions: stubVersions(await readFile(path)), plugins };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const paths = process.argv.slice(2);
  if (paths.length === 0) {
    console.error("usage: bun scripts/check-nsis-installer.ts <setup.exe>...");
    process.exit(2);
  }
  const results = await Promise.all(paths.map(async (path) => checkInstaller(await readInstaller(path), path)));
  for (const line of results.flatMap((result) => result.lines)) console.log(line);
  process.exit(results.every((result) => result.ok) ? 0 : 1);
}
