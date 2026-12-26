#!/usr/bin/env bun
/**
 * Packages this checkout twice for this computer's CPU, as the version to update from and the one to update to
 * (rehearse.ts): `bun run pack:rehearsal AppImage` or `deb`.
 */
import { execFileSync } from "node:child_process";

const run = (...command: readonly string[]): void => {
  execFileSync("bun", command, { stdio: "inherit", env: { ...process.env, DORITERM_E2E_RELEASE_KEYS: "1" } });
};
const target = process.argv[2] ?? "AppImage";
for (const part of ["build:web", "build", "build:host"]) run("run", part);
for (const version of ["9.0.1", "9.0.2"]) {
  run(
    "x",
    "electron-builder",
    "--linux",
    target,
    `--${process.arch}`,
    "--publish",
    "never",
    `-c.extraMetadata.version=${version}`,
    `-c.directories.output=dist/rehearsal/${version}`,
  );
}
