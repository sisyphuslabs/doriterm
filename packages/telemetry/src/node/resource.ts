import type { TelemetryHostArch, TelemetryOsType } from "../types.ts";

export function detectOsType(platform: string = process.platform): TelemetryOsType {
  switch (platform) {
    case "darwin":
      return "darwin";
    case "win32":
      return "windows";
    default:
      return "linux";
  }
}

export function detectHostArch(arch: string = process.arch): TelemetryHostArch {
  switch (arch) {
    case "x64":
      return "amd64";
    case "arm64":
      return "arm64";
    case "ia32":
      return "x86";
    case "arm":
      return "arm32";
    default:
      return "other";
  }
}
