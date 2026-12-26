import type { ShippedCore } from "@doriface/host/hc-install";
import { join } from "node:path";

/**
 * Doriterm's own herdr-core for Windows on ARM (#4744), built by .github/workflows/core-windows-arm64.yml: herdr-core has
 * no such build yet. The ARM64 installer carries the zip (scripts/fetch-shipped-core.ts); the app installs nothing else
 * than these very bytes.
 */
export const SHIPPED_CORE = {
  file: "herdr-core-windows-aarch64.zip",
  version: "0.1.23",
  sha256: "2bd551c18749f8db645ac2850dffbe4d6ae7088ac6d55d9c3e85816edcc08d82",
  url: "https://github.com/sisyphuslabs/doriterm/releases/download/core-0.1.23-windows-arm64/herdr-core-windows-aarch64.zip",
} as const;

/** The herdr-core this app came with, or undefined where herdr-core's own release is installed instead. */
export function shippedCore(platform: NodeJS.Platform, arch: string, resourcesPath: string): ShippedCore | undefined {
  if (platform !== "win32" || arch !== "arm64") return undefined;
  const { file, version, sha256 } = SHIPPED_CORE;
  return { path: join(resourcesPath, "core", file), version, sha256 };
}
