#!/usr/bin/env bun
/**
 * Builds a release of the Android or iOS app (#708) and uploads nothing.
 *
 *   bun apps/mobile/scripts/release-build.ts <android|ios> [v<x.y.z>] [--signed]
 *
 * Without a tag the build is 0.0.0 (1), which no store takes. `--signed` stops before building when a key is missing.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";

const APP = join(import.meta.dir, "..");
const FIREBASE = join(APP, "android/app/google-services.json");
/** What signs the Android upload; android/app/build.gradle reads the same names. */
const ANDROID_KEYS = [
  "DORITERM_ANDROID_KEYSTORE",
  "DORITERM_ANDROID_KEYSTORE_PASSWORD",
  "DORITERM_ANDROID_KEY_ALIAS",
  "DORITERM_ANDROID_KEY_PASSWORD",
] as const;

export interface AppVersion {
  readonly name: string;
  /** The build number, which a store only takes when it is higher than the last one. */
  readonly build: number;
}

/** A release tag as the apps carry it: v0.1.154 is 0.1.154, build 1154. */
export function versionOf(tag: string | undefined): AppVersion {
  if (tag === undefined) return { name: "0.0.0", build: 1 };
  const [, major, minor, patch] = /^v(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(tag) ?? [];
  const build = Number(major) * 1_000_000 + Number(minor) * 1_000 + Number(patch);
  if (!(build > 0)) throw new Error(`${tag} is not a release tag like v0.1.154`);
  return { name: tag.slice(1), build };
}

/** What a signed Android build still needs, by name. */
export function missingAndroidKeys(
  env: Readonly<Record<string, string | undefined>>,
  exists: (path: string) => boolean = existsSync,
): readonly string[] {
  const missing: string[] = ANDROID_KEYS.filter((name) => !env[name]);
  const keystore = env["DORITERM_ANDROID_KEYSTORE"];
  if (keystore && !exists(keystore)) missing.push("the file DORITERM_ANDROID_KEYSTORE names");
  if (!exists(FIREBASE)) missing.push("android/app/google-services.json");
  return missing;
}

async function run(command: readonly string[], cwd: string): Promise<void> {
  const code = await Bun.spawn([...command], { cwd, stdout: "inherit", stderr: "inherit" }).exited;
  if (code !== 0) throw new Error(`${command[0]} exited with ${code}`);
}

async function android(version: AppVersion, signed: boolean): Promise<void> {
  const missing = signed ? missingAndroidKeys(process.env) : [];
  if (missing.length > 0) throw new Error(`a signed Android build needs ${missing.join(", ")}`);
  await run(["bun", "run", "sync:android"], APP);
  // Google Play takes a bundle; the unsigned check builds the package a phone would install.
  const task = signed ? ["bundleRelease", "-Psigned"] : ["assembleRelease"];
  const numbers = [`-PappVersionName=${version.name}`, `-PappVersionCode=${version.build}`];
  await run(["./gradlew", "--no-daemon", ...task, ...numbers], join(APP, "android"));
}

async function ios(version: AppVersion, signed: boolean): Promise<void> {
  if (signed) throw new Error("a signed iOS build needs an Apple Developer team, which is not set up yet (#708)");
  await run(["bun", "run", "sync:ios"], APP);
  const command = "xcodebuild -project App.xcodeproj -scheme App -configuration Release -sdk iphoneos";
  const numbers = [`MARKETING_VERSION=${version.name}`, `CURRENT_PROJECT_VERSION=${version.build}`];
  const target = ["-destination", "generic/platform=iOS", "CODE_SIGNING_ALLOWED=NO"];
  await run([...command.split(" "), ...target, ...numbers, "build"], join(APP, "ios/App"));
}

if (import.meta.main) {
  const words = process.argv.slice(2).filter((word) => word !== "--signed");
  const [platform, tag, ...rest] = words;
  const build = platform === "android" ? android : platform === "ios" ? ios : undefined;
  try {
    if (build === undefined || rest.length > 0)
      throw new Error("usage: release-build.ts <android|ios> [tag] [--signed]");
    await build(versionOf(tag), process.argv.includes("--signed"));
  } catch (error) {
    console.error(`release build: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}
