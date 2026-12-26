#!/usr/bin/env bun
/**
 * Reads the fuse wire back from a packaged binary (or a macOS .app) and compares it with a profile in fuse-profile.ts:
 * `bun scripts/check-fuses.ts --profile <release|e2e> <binary-or-.app>`. Prints `FUSES_OK <profile> <path>` and exits
 * 0, or one `FUSE_MISMATCH <name> expected=<x> found=<y>` line per difference and exits 1. Every wire in the file is
 * read, so each slice of a universal Mach-O is checked; a mismatch in a slice other than the first names it.
 */
import { FuseV1Options } from "@electron/fuses";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { FUSE_PROFILES, type FuseProfile } from "./fuse-profile.ts";

const FUSE_KEYS: Readonly<Record<FuseV1Options, string>> = {
  [FuseV1Options.RunAsNode]: "runAsNode",
  [FuseV1Options.EnableCookieEncryption]: "enableCookieEncryption",
  [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: "enableNodeOptionsEnvironmentVariable",
  [FuseV1Options.EnableNodeCliInspectArguments]: "enableNodeCliInspectArguments",
  [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: "enableEmbeddedAsarIntegrityValidation",
  [FuseV1Options.OnlyLoadAppFromAsar]: "onlyLoadAppFromAsar",
  [FuseV1Options.LoadBrowserProcessSpecificV8Snapshot]: "loadBrowserProcessSpecificV8Snapshot",
  [FuseV1Options.GrantFileProtocolExtraPrivileges]: "grantFileProtocolExtraPrivileges",
  [FuseV1Options.WasmTrapHandlers]: "wasmTrapHandlers",
};

/** @electron/fuses' marker before each wire, then the wire's version byte, its length byte and one byte per fuse. */
const SENTINEL = Buffer.from("dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX");
const WIRE_VERSION = 1;
const ENABLE = 0x31;
const DISABLE = 0x30;

/** The file that holds the wire: a macOS app keeps it in its Electron Framework, as @electron/fuses resolves it. */
const fuseFile = (path: string): string =>
  path.endsWith(".app")
    ? join(path, "Contents", "Frameworks", "Electron Framework.framework", "Electron Framework")
    : path;

/** Every wire in `bytes`, one per slice; throws when there is none or one has a version this checker does not read. */
export function fuseWires(bytes: Buffer): readonly (readonly number[])[] {
  const wires: number[][] = [];
  for (let at = bytes.indexOf(SENTINEL); at !== -1; at = bytes.indexOf(SENTINEL, at + SENTINEL.length)) {
    const start = at + SENTINEL.length;
    if (bytes[start] !== WIRE_VERSION)
      throw new Error(`fuse wire version ${String(bytes[start])} is not ${WIRE_VERSION}`);
    const length = bytes[start + 1] ?? 0;
    wires.push([...bytes.subarray(start + 2, start + 2 + length)]);
  }
  if (wires.length === 0) throw new Error("no Electron fuse wire in this file");
  return wires;
}

const shown = (state: number | undefined): string =>
  state === ENABLE ? "true" : state === DISABLE ? "false" : state === undefined ? "absent" : `0x${state.toString(16)}`;

/** The lines check-fuses prints for `path` against `profile`; `ok` is whether every wire in it matches. */
export async function checkFuses(path: string, profile: FuseProfile): Promise<{ ok: boolean; lines: string[] }> {
  const wires = fuseWires(await readFile(fuseFile(path)));
  const lines: string[] = [];
  for (const [slice, wire] of wires.entries()) {
    for (const [index, key] of Object.entries(FUSE_KEYS)) {
      const expected = FUSE_PROFILES[profile][key];
      if (expected === undefined) continue;
      const state = wire[Number(index)];
      if (state === (expected ? ENABLE : DISABLE)) continue;
      const where = slice === 0 ? "" : ` slice=${String(slice)}`;
      lines.push(`FUSE_MISMATCH ${key} expected=${String(expected)} found=${shown(state)}${where}`);
    }
  }
  return lines.length === 0 ? { ok: true, lines: [`FUSES_OK ${profile} ${path}`] } : { ok: false, lines };
}

const isProfile = (value: string | undefined): value is FuseProfile => value === "release" || value === "e2e";

if (import.meta.main) {
  const [flag, profile, path] = process.argv.slice(2);
  if (flag !== "--profile" || !isProfile(profile) || path === undefined) {
    console.error("usage: bun scripts/check-fuses.ts --profile <release|e2e> <binary-or-.app>");
    process.exit(2);
  }
  const result = await checkFuses(path, profile);
  for (const line of result.lines) console.log(line);
  process.exit(result.ok ? 0 : 1);
}
