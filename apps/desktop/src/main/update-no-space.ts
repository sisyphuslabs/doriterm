import { rmSync, statSync } from "node:fs";
import type { UpdateNotice } from "../shared/update.ts";
import { isBelow } from "./updater.ts";
import { readSaved, writeSaved, type Log } from "./window-state.ts";

const MAX_BYTES = 1024;
const megabytes = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 0 && value < 10_000_000;

export interface NoSpaceFiles {
  /** Written by the Windows installer when a version did not fit (build/installer.nsh). */
  readonly refused: string;
  /** The last version the person was told about. */
  readonly told: string;
}

/** Any program of this person can write the file, so it is only ever text to show: numbers, a version and a drive's name. */
function takeRefusal(file: string, log?: Log) {
  const size = statSync(file, { throwIfNoEntry: false })?.size;
  if (size === undefined) return undefined;
  const saved = size <= MAX_BYTES ? Object(readSaved(file, log)) : {};
  try {
    rmSync(file, { force: true, recursive: true });
  } catch (error) {
    log?.(`could not remove ${file}: ${String(error)}`);
  }
  const [version, needsMb, freeMb, drive] = ["version", "needsMb", "freeMb", "drive"].map((name): unknown =>
    Reflect.get(saved, name),
  );
  if (typeof version !== "string" || !/^\d{1,5}\.\d{1,5}\.\d{1,5}(?:-[\w.]{1,30})?$/.test(version)) return undefined;
  if (!megabytes(needsMb) || !megabytes(freeMb)) return undefined;
  const known = typeof drive === "string" && /^[A-Za-z]:$/.test(drive);
  return { version, needsMb, freeMb, drive: known ? drive : null };
}

/**
 * What the installer refused for want of disk space since the last launch (#5077), to be said once per version (#5070):
 * a silent update tells nobody, and it is refused again at every quit. Nothing once that version, or a newer one, runs.
 */
export function takeNoSpaceNotice(files: NoSpaceFiles, current: string, log?: Log): UpdateNotice | undefined {
  const refusal = takeRefusal(files.refused, log);
  if (refusal === undefined || !isBelow(current, refusal.version)) return undefined;
  if (Reflect.get(Object(readSaved(files.told, log)), "version") === refusal.version) return undefined;
  writeSaved(files.told, { version: refusal.version }, log);
  return { kind: "no-space", ...refusal };
}
