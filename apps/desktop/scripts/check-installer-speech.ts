#!/usr/bin/env bun
/**
 * Fails a built Windows installer that can't dictate: `bun scripts/check-installer-speech.ts <setup.exe>`.
 * It lists the app archive inside the installer, so a program that was built but left out of the package is caught too
 * (#749), and so is a native file that needs the Visual C++ runtime, which no installer carries and not every PC has.
 * Prints `SPEECH_OK <path>` and exits 0, or one `SPEECH_MISSING ...` or `SPEECH_RUNTIME ...` line per problem and exits
 * 1. Needs the full 7-Zip, as check-nsis-installer.ts does.
 */
import { mkdir, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sevenZip } from "./check-nsis-installer.ts";

/** Where the packaged app loads the SAPI addon and speech-whisper from (src/main), inside the app archive. */
export const SPEECH_FILES = [
  "resources/native/speech.node",
  "resources/native/speech-whisper.exe",
  "resources/native/whisper.dll",
  "resources/native/ggml.dll",
  "resources/native/ggml-base.dll",
  "resources/native/speech-whisper-licenses.txt",
];

/** What one installer's app archives hold: each archive's 7-Zip listing (`7z l -slt`), by its name. */
export type AppListings = Readonly<Record<string, string>>;

/** Whether a listing names `file` as a file with bytes in it. */
const holds = (listing: string, file: string): boolean =>
  listing
    .replaceAll("\r", "")
    .split("\n\n")
    .some((entry) => {
      const path = /^Path = (.*)$/m.exec(entry)?.[1]?.replaceAll("\\", "/");
      return path === file && Number(/^Size = (\d+)$/m.exec(entry)?.[1] ?? 0) > 0;
    });

/** The lines the check prints for one installer; `ok` is whether every app archive in it holds every file. */
export function checkSpeech(apps: AppListings, path: string): { ok: boolean; lines: string[] } {
  const names = Object.keys(apps);
  if (names.length === 0) return { ok: false, lines: [`SPEECH_MISSING ${path}: no app archive in the installer`] };
  const lines = names.flatMap((name) =>
    SPEECH_FILES.filter((file) => !holds(apps[name] ?? "", file)).map(
      (file) => `SPEECH_MISSING ${path}: ${name} has no ${file}`,
    ),
  );
  return lines.length === 0 ? { ok: true, lines: [`SPEECH_OK ${path}`] } : { ok: false, lines };
}

/** A library of the Visual C++ redistributable, as an import table names it. */
const RUNTIME = /\b(?:msvcp|vcruntime|concrt|vcomp)\d+[\w-]*\.dll/gi;

/** One line per native file that loads the Visual C++ runtime; `files` holds each one's bytes by its path. */
export function checkRuntime(files: ReadonlyMap<string, Buffer>, path: string): string[] {
  return [...files].flatMap(([file, bytes]) => {
    const needs = new Set(
      bytes
        .toString("latin1")
        .match(RUNTIME)
        ?.map((name) => name.toLowerCase()),
    );
    return needs.size === 0 ? [] : [`SPEECH_RUNTIME ${path}: ${file} needs ${[...needs].toSorted().join(", ")}`];
  });
}

/** What the app archives ($PLUGINSDIR/app-64.7z, app-arm64.7z) of the installer at `path` hold. */
async function readApps(path: string): Promise<{ listings: AppListings; natives: ReadonlyMap<string, Buffer> }> {
  const dir = await mkdtemp(join(tmpdir(), "speech-check-"));
  try {
    await sevenZip(["e", "-y", `-o${dir}`, path, "$PLUGINSDIR/app-*.7z"]);
    const names = await readdir(dir);
    const listings = await Promise.all(names.map((name) => sevenZip(["l", "-slt", join(dir, name)])));
    // Made first: 7-Zip makes no folder for an archive without native files.
    const unpack = async (name: string): Promise<void> => {
      const into = join(dir, `${name}-files`);
      await mkdir(into);
      await sevenZip(["x", "-y", `-o${into}`, join(dir, name), "resources/native"]);
    };
    await Promise.all(names.map(unpack));
    const paths = (await Promise.all(names.map((name) => readdir(join(dir, `${name}-files`), { recursive: true }))))
      .flatMap((files, index) => files.map((file) => join(`${names[index]}-files`, file)))
      .filter((file) => /\.(?:node|exe|dll)$/i.test(file));
    const natives = await Promise.all(paths.map(async (file) => [file, await readFile(join(dir, file))] as const));
    return {
      listings: Object.fromEntries(names.map((name, index) => [name, listings[index] ?? ""])),
      natives: new Map(natives),
    };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const paths = process.argv.slice(2);
  if (paths.length === 0) {
    console.error("usage: bun scripts/check-installer-speech.ts <setup.exe>...");
    process.exit(2);
  }
  const results = await Promise.all(
    paths.map(async (path) => {
      const { listings, natives } = await readApps(path);
      const speech = checkSpeech(listings, path);
      const runtime = checkRuntime(natives, path);
      return runtime.length === 0 ? speech : { ok: false, lines: [...(speech.ok ? [] : speech.lines), ...runtime] };
    }),
  );
  for (const line of results.flatMap((result) => result.lines)) console.log(line);
  process.exit(results.every((result) => result.ok) ? 0 : 1);
}
