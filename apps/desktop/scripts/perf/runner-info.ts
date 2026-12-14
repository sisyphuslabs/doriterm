#!/usr/bin/env bun
/**
 * What machine a perf-windows run measured on (#3459 W1), as JSON on stdout: the runner image, OS build, CPU, memory,
 * display adapters and their driver, and the builds under test (BUILD_A / BUILD_B from build-apps.sh).
 */
import { cpus, release, totalmem, type as osType } from "node:os";

const windowsFacts = async (): Promise<unknown> => {
  if (process.platform !== "win32") return undefined;
  const script = [
    "$os = Get-CimInstance Win32_OperatingSystem | Select-Object Caption,Version,BuildNumber",
    "$gpu = Get-CimInstance Win32_VideoController | Select-Object Name,DriverVersion,CurrentHorizontalResolution,CurrentVerticalResolution",
    "@{ os = $os; gpu = @($gpu) } | ConvertTo-Json -Depth 4 -Compress",
  ].join("; ");
  const text = await Bun.$`powershell.exe -NoProfile -Command ${script}`.text();
  return JSON.parse(text) as unknown;
};

const info = {
  image: `${process.env["ImageOS"] ?? "?"} ${process.env["ImageVersion"] ?? "?"}`,
  os: `${osType()} ${release()}`,
  arch: process.arch,
  cpu: cpus()[0]?.model ?? "?",
  cores: cpus().length,
  memoryGB: Math.round((totalmem() / 1024 ** 3) * 10) / 10,
  buildA: process.env["BUILD_A"],
  buildB: process.env["BUILD_B"],
  windows: await windowsFacts(),
};
console.log(JSON.stringify(info, null, 2));
