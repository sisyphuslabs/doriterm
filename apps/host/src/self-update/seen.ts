import { field } from "../rpc-lines.ts";
import { readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { compareVersions } from "@doriface/protocol/release-version";
import type { HostManifest } from "./manifest.ts";

/** The newest host manifest this host verified on one channel, and the UTC day it last noted that one as old. */
export interface SeenManifest {
  readonly version: string;
  readonly issued?: number;
  readonly notedStale?: string;
}

export type SeenRecord = Readonly<Partial<Record<"stable" | "beta", SeenManifest>>>;

/** A manifest older than this when it is verified is noted in the log; the mirror re-signs its channels every week. */
export const STALE_AFTER_SECONDS = 45 * 24 * 60 * 60;

const FILE = "update-seen.json";

function parseSeen(value: unknown): SeenManifest | undefined {
  const version = field(value, "version");
  const issued = field(value, "issued");
  const notedStale = field(value, "notedStale");
  if (typeof version !== "string") return undefined;
  return {
    version,
    ...(typeof issued === "number" ? { issued } : {}),
    ...(typeof notedStale === "string" ? { notedStale } : {}),
  };
}

/** update-seen.json in `stateDir`; a missing or unreadable file is no record, so a first check behaves as before. */
export async function readSeen(stateDir: string): Promise<SeenRecord> {
  let value: unknown;
  try {
    value = JSON.parse(await readFile(join(stateDir, FILE), "utf8"));
  } catch {
    return {};
  }
  const stable = parseSeen(field(value, "stable"));
  const beta = parseSeen(field(value, "beta"));
  return { ...(stable === undefined ? {} : { stable }), ...(beta === undefined ? {} : { beta }) };
}

export async function writeSeen(stateDir: string, record: SeenRecord): Promise<void> {
  const path = join(stateDir, FILE);
  await writeFile(`${path}.new`, `${JSON.stringify(record)}\n`, { mode: 0o600 });
  await rename(`${path}.new`, path);
}

/**
 * The channel's record once `manifest` (not older than `seen`) verified at `now` (ms), and the line to log when it was
 * signed more than STALE_AFTER_SECONDS ago, at most once per UTC day. Only the log notes it: the outcome is unchanged.
 */
export function afterVerified(
  channel: string,
  manifest: HostManifest,
  seen: SeenManifest | undefined,
  now: number,
): { readonly entry: SeenManifest; readonly note?: string } {
  const sameVersion = seen !== undefined && compareVersions(manifest.version, seen.version) === 0;
  const issued = manifest.issued ?? (sameVersion ? seen.issued : undefined);
  const today = new Date(now).toISOString().slice(0, 10);
  const age = manifest.issued === undefined ? 0 : Math.floor(now / 1000) - manifest.issued;
  const stale = age > STALE_AFTER_SECONDS && seen?.notedStale !== today;
  const notedStale = stale ? today : seen?.notedStale;
  const entry = {
    version: manifest.version,
    ...(issued === undefined ? {} : { issued }),
    ...(notedStale === undefined ? {} : { notedStale }),
  };
  if (!stale) return { entry };
  const days = Math.floor(age / (24 * 60 * 60));
  return { entry, note: `the ${channel} manifest for ${manifest.version} was signed ${days} days ago` };
}

/** Whether `manifest` is older than the one recorded: a lower version, or the same one signed earlier. */
export function olderThanSeen(manifest: HostManifest, seen: SeenManifest | undefined): boolean {
  if (seen === undefined) return false;
  const order = compareVersions(manifest.version, seen.version);
  if (order !== 0) return order < 0;
  return manifest.issued !== undefined && seen.issued !== undefined && manifest.issued < seen.issued;
}
