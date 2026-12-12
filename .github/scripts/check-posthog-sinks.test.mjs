import { describe, expect, it } from "bun:test";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ALLOWLIST } from "./check-posthog-sinks.mjs";
import { registerGuardSuite } from "./vendor-sink-guard/shared-suite.mjs";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

registerGuardSuite({
  describe,
  it,
  expect,
  repoRoot: REPO_ROOT,
  allowlist: ALLOWLIST,
  skippedFiles: [".github/scripts/check-posthog-sinks.mjs", ".github/scripts/check-posthog-sinks.test.mjs"],
  skippedPrefixes: [".github/scripts/vendor-sink-guard"],
  requiredPaths: ["apps/landing/docs"],
});
