import { expect, test } from "bun:test";
import { BUNDLED_SKILL } from "./bundled.ts";

test("every background run the bundled skill teaches outlives the agent that starts it (#2990)", () => {
  const lines = BUNDLED_SKILL.files.flatMap((file) => file.text.split("\n").map((line) => `${file.path}: ${line}`));
  const cliRuns = lines.filter((line) => /: hc run --bg\b/.test(line));
  const sdkSpawns = lines.filter((line) => /\bbox\.spawn\(/.test(line));
  expect(cliRuns.length + sdkSpawns.length).toBeGreaterThan(0);
  expect(cliRuns.filter((line) => !/ --outlive-parent\b/.test(line))).toEqual([]);
  expect(sdkSpawns.filter((line) => /outliveParent:\s*false/.test(line))).toEqual([]);
});
