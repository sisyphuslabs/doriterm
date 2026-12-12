#!/usr/bin/env bun
/**
 * CI guard: forbid direct external analytics vendor sinks across all 5 vendor families
 * (PostHog, Firebase/GA, Mixpanel, Amplitude, Segment) per Product Event Publishing Standard v1.
 *
 * Uses the shared zero-dependency `vendor-sink-guard/` module set (mirroring
 * `@sisyphuslabs/dori-common/telemetry/guard` plus Cloudflare Pages `_headers` and mobile SDKs)
 * so this AGPL-3.0-only repo stays free of private dependencies.
 */
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runGuardCli, scanDirectory, scanText } from "./vendor-sink-guard/scan.mjs";

export { scanDirectory, scanText };
export const ALLOWLIST = new Map();

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const SELF_FILES = [".github/scripts/check-posthog-sinks.mjs", ".github/scripts/check-posthog-sinks.test.mjs"];
const SELF_PREFIXES = [".github/scripts/vendor-sink-guard"];

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const code = await runGuardCli({
    rootDir: ROOT,
    allowlist: ALLOWLIST,
    skippedFiles: SELF_FILES,
    skippedPrefixes: SELF_PREFIXES,
    label: "check-posthog-sinks",
  });
  process.exit(code);
}
