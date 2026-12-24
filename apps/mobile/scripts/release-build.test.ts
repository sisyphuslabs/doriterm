import { expect, test } from "bun:test";
import { join } from "node:path";
import { missingAndroidKeys, versionOf } from "./release-build.ts";

test("the version and a rising build number come from the release tag (#708)", () => {
  expect(versionOf("v0.1.154")).toEqual({ name: "0.1.154", build: 1154 });
  expect(versionOf(undefined)).toEqual({ name: "0.0.0", build: 1 });
  const builds = ["v0.1.9", "v0.1.10", "v0.2.0", "v1.0.0"].map((tag) => versionOf(tag).build);
  expect(builds).toEqual(builds.toSorted((a, b) => a - b));
  expect(new Set(builds).size).toBe(builds.length);
});

test.each(["0.1.154", "v0.1", "v0.1.81-rc.3995", "v0.0.0", "v0.1.1000"])("%s is no release tag for an app", (tag) => {
  expect(() => versionOf(tag)).toThrow("is not a release tag");
});

test("a signed Android build names everything it is missing (#708)", () => {
  const keys = {
    DORITERM_ANDROID_KEYSTORE: "/keys/upload.jks",
    DORITERM_ANDROID_KEYSTORE_PASSWORD: "a",
    DORITERM_ANDROID_KEY_ALIAS: "b",
    DORITERM_ANDROID_KEY_PASSWORD: "c",
  };
  expect(missingAndroidKeys(keys, () => true)).toEqual([]);
  expect(missingAndroidKeys({ ...keys, DORITERM_ANDROID_KEY_ALIAS: "" }, () => true)).toEqual([
    "DORITERM_ANDROID_KEY_ALIAS",
  ]);
  expect(missingAndroidKeys(keys, () => false)).toHaveLength(2);
});

// No program can be found on this PATH, so a build that started one would fail with another message.
test.each([
  ["android", "a signed Android build needs DORITERM_ANDROID_KEYSTORE,"],
  ["ios", "a signed iOS build needs an Apple Developer team"],
])("a signed %s build without its keys stops before it builds (#708)", async (platform, message) => {
  const script = join(import.meta.dir, "release-build.ts");
  const run = Bun.spawn([process.execPath, script, platform, "v0.1.154", "--signed"], {
    env: { HOME: process.env["HOME"], PATH: "/nowhere" },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stderr, code] = await Promise.all([new Response(run.stderr).text(), run.exited]);
  expect(stderr).toContain(message);
  expect(code).toBe(1);
});
