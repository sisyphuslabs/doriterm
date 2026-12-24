#!/usr/bin/env bun
/**
 * Writes down every change of the app, the version beside it and Squirrel's installer, ten times a second, while the
 * proof itself waits for something (#5076): proof-watch.ts <app> <previous version> <file>.
 */
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const [app, previous, file] = process.argv.slice(2);
if (app === undefined || previous === undefined || file === undefined) throw new Error("an app, a copy and a file");
const program = join(app, "Contents", "MacOS", "Doriterm");
const installer = join(app, "Contents", "Frameworks", "Squirrel.framework", "Versions", "A", "Resources", "ShipIt");
const helper = join(
  app,
  "Contents",
  "Frameworks",
  "Electron Framework.framework",
  "Versions",
  "A",
  "Electron Framework",
);
let last = "";
for (;;) {
  const lines = (spawnSync("ps", ["-axo", "pid=,command="], { encoding: "utf8" }).stdout ?? "").split("\n");
  const running = (holds: (command: string) => boolean): string =>
    lines
      .map((line) => /^\s*(\d+) (.*)$/.exec(line))
      .filter((found) => found !== null && holds(found[2] ?? ""))
      .map((found) => found?.[1])
      .join(" ") || "none";
  const now = [
    `files: folder ${existsSync(app)}, program ${existsSync(program)}, engine ${existsSync(helper)}, installer ${existsSync(installer)}`,
    `app ${running((command) => command === program || command.startsWith(`${program} `))}`,
    `previous ${running((command) => command.startsWith(join(previous, "Contents", "MacOS", "Doriterm")))}`,
    `ShipIt ${running((command) => command.includes("Resources/ShipIt "))}`,
  ].join(" | ");
  if (now !== last) appendFileSync(file, `${new Date().toISOString().slice(11, 23)} ${now}\n`);
  last = now;
  Bun.sleepSync(100);
}
