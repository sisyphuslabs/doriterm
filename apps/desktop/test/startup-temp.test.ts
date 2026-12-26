import { afterEach, expect, test } from "bun:test";
import { launchUntilReady } from "../src/main/startup.ts";

const before = process.env["TMPDIR"];
afterEach(() => {
  if (before === undefined) delete process.env["TMPDIR"];
  else process.env["TMPDIR"] = before;
});

/** The temporary folder the app has when it takes the lock, and the one what it starts afterwards has. */
async function foldersOf(platform: "linux" | "darwin", own: string): Promise<(string | undefined)[]> {
  process.env["TMPDIR"] = own;
  const seen: (string | undefined)[] = [];
  const app = {
    commandLine: { appendSwitch: () => undefined, hasSwitch: () => false },
    enableSandbox: () => undefined,
    requestSingleInstanceLock: () => {
      seen.push(process.env["TMPDIR"]);
      return true;
    },
    quit: () => undefined,
    whenReady: () => Promise.resolve(),
  };
  await launchUntilReady(app, platform, () => void seen.push(process.env["TMPDIR"]));
  return seen;
}

test("on Linux a temporary folder too long for Chromium's lock socket is left out for the lock alone (#3246)", async () => {
  const fits = `/${"t".repeat(73)}`;
  const long = `${fits}t`;
  expect(await foldersOf("linux", fits)).toEqual([fits, fits]);
  expect(await foldersOf("linux", long)).toEqual(["/tmp", long]);
  expect(await foldersOf("darwin", long)).toEqual([long, long]);
});
