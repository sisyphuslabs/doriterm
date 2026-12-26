#!/usr/bin/env bun
// Fails fast when bun is older than package.json engines.bun. Bun before 1.5.0 has no builtin `lint` or `fmt`, so
// `bun lint` there runs the package script of the same name, which runs `bun lint` again, without end.
import * as NodeFS from "node:fs";

const manifest = JSON.parse(NodeFS.readFileSync(new URL("../../package.json", import.meta.url), "utf8"));
const range = String(manifest.engines.bun);
const required = range.match(/\d+\.\d+\.\d+/)?.[0];
const found = process.versions.bun;

function isOlder(version, minimum) {
  const have = version.split(".").map(Number);
  const need = minimum.split(".").map(Number);
  for (let i = 0; i < 3; i += 1) {
    if (have[i] !== need[i]) return have[i] < need[i];
  }
  return false;
}

if (required === undefined || found === undefined || isOlder(found, required)) {
  console.error(`This repository needs bun ${range}; found ${found ?? "none"}. Upgrade with: bun upgrade`);
  process.exit(1);
}
