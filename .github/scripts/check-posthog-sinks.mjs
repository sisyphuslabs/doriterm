// No direct external analytics sink (Product Event Publishing Standard v1, Gates E1-E4):
// product events go through the omo collector, never directly to PostHog, Firebase/GA,
// Mixpanel, Amplitude, or Segment. The allowlist is EMPTY by design; any new sink fails CI.
// Tests, fixtures, docs and vendored trees are not scanned.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SKIPPED_DIRS = new Set([
  "node_modules",
  "dist",
  "build",
  "out",
  ".repos",
  "vendor",
  "test",
  "tests",
  "__tests__",
  "fixtures",
  "docs",
]);

const VENDOR_SDK_SPECIFIER =
  /\b(?:from|import|require(?:\.resolve)?)\s*(?:\(\s*)?["'](?:posthog(?:-[\w-]+)?|@posthog\/[\w/-]+|firebase\/analytics|@firebase\/analytics|react-ga4?|mixpanel(?:-browser)?|@amplitude\/[\w/-]+|amplitude-js|@segment\/analytics-[\w-]+|analytics-node)(?:\/[^"']*)?["']/;

const VENDOR_SINK_PATTERNS = [
  VENDOR_SDK_SPECIFIER,
  // PostHog: constructor, ingest hosts, project key, capture endpoints
  /\bnew\s+PostHog\b/,
  /(?<![a-z0-9.-])(?:[a-z0-9-]+\.i|app|us|eu)\.posthog\.com(?![a-z0-9.-])/i,
  /\bphc_[a-zA-Z0-9_]{8,}\b/,
  /["'`](?:https?:\/\/[^\s"'`]*posthog[^\s"'`]*)?\/(?:batch|capture|i\/v0\/e)\/?["'`]/i,
  // Firebase / Google Analytics: Measurement Protocol hosts, gtag(), collect endpoints
  /(?<![a-z0-9.-])(?:(?:[a-z0-9-]+\.)*(?:google-analytics\.com|googletagmanager\.com)|analytics\.google\.com)(?![a-z0-9.-])/i,
  /(?<![A-Za-z0-9_$.])(?:(?:window|globalThis|self)\??\.)?gtag\s*(?:\?\.)?\s*\(/,
  /(?:["'`}]|https?:\/\/[^\s"'`]+)\/(?:debug\/mp|mp|g)\/collect\/?(?=["'`?#\s]|$)/i,
  // Mixpanel: ingest hosts
  /(?<![a-z0-9.-])(?:api(?:-[a-z0-9-]+)?\.mixpanel\.com|cdn\.mxpnl\.com)(?![a-z0-9.-])/i,
  // Amplitude: ingest hosts
  /(?<![a-z0-9.-])(?:api2?|api\.eu|regionconfig|cdn)\.amplitude\.com(?![a-z0-9.-])/i,
  // Segment: ingest hosts
  /(?<![a-z0-9.-])(?:api\.segment\.io|cdn\.segment\.com|(?:events|in)\.eu1\.segmentapis\.com)(?![a-z0-9.-])/i,
];

export function isSource(path) {
  if (!/\.(?:[cm]?[jt]sx?|rs|py|go|swift|kt)$/.test(path) || /\.d\.[cm]?ts$/.test(path)) return false;
  if (/\.(?:test|spec|fixture)\./.test(path)) return false;
  if (path.endsWith("check-posthog-sinks.mjs")) return false;
  return !path.split("/").some((part) => SKIPPED_DIRS.has(part));
}

export function hasSink(source) {
  return VENDOR_SINK_PATTERNS.some((pattern) => pattern.test(source));
}

export function check(root) {
  const paths = execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })
    .split("\0")
    .filter((path) => path !== "" && isSource(path));
  const sinks = paths.filter((path) => hasSink(readFileSync(resolve(root, path), "utf8")));
  return { scanned: paths.length, sinks };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { scanned, sinks } = check(resolve(fileURLToPath(import.meta.url), "../../.."));
  for (const path of sinks)
    console.error(
      `${path}: direct external analytics client, ingest endpoint, or project key; send through the omo collector`,
    );
  console.log(`vendor-sinks: ${scanned} source files; ${sinks.length} sinks (allowlist is empty)`);
  if (sinks.length > 0) process.exitCode = 1;
}
