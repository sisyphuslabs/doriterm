import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { floorProblem } from "../../.github/scripts/first-dual-signed.ts";

const INSTALLER = readFileSync(join(import.meta.dir, "..", "..", "apps", "host", "install", "install.sh"), "utf8");
const naming = (version: string): string => INSTALLER.replace(/^MLDSA65_SINCE=".*"$/m, `MLDSA65_SINCE="${version}"`);

test("a release is refused until install.sh names the first release signed with both keys, itself or an earlier one", () => {
  expect(floorProblem(naming(""), "0.1.140")).toContain('set MLDSA65_SINCE="0.1.140"');
  expect(floorProblem(naming("0.1.140"), "0.1.140")).toBeUndefined();
  expect(floorProblem(naming("0.1.140"), "0.1.141")).toBeUndefined();
  expect(floorProblem(naming("0.1.140"), "0.2.0-rc.1")).toBeUndefined();
  // A candidate of that very release already carries both signatures.
  expect(floorProblem(naming("0.1.140"), "0.1.140-rc.1")).toBeUndefined();
  expect(floorProblem(naming("0.1.141"), "0.1.140")).toContain("later than 0.1.140");
  expect(floorProblem(naming("v0.1.140"), "0.1.140")).toContain("X.Y.Z");
  expect(floorProblem("#!/bin/sh\n", "0.1.140")).toContain("no MLDSA65_SINCE");
});
