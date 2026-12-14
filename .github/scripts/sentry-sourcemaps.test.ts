import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { filesUnder, stripSourceMaps, uploadPlan } from "./sentry-sourcemaps.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

async function build(): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), "sourcemaps-"));
  dirs.push(dir);
  mkdirSync(join(dir, "assets"));
  await Bun.write(join(dir, "assets", "index-1.js"), "console.log(1);\n//# sourceMappingURL=index-1.js.map\n");
  await Bun.write(join(dir, "assets", "index-1.js.map"), '{"version":3}');
  await Bun.write(join(dir, "main.js"), "run();\n");
  await Bun.write(join(dir, "main.js.map"), '{"version":3}');
  await Bun.write(join(dir, "index.html"), "<!doctype html>");
  return dir;
}

describe("stripSourceMaps", () => {
  test("removes every map and every comment that points at one, and leaves the rest", async () => {
    const dir = await build();
    expect(await stripSourceMaps(dir)).toBe(2);
    expect(
      filesUnder(dir)
        .map((file) => file.slice(dir.length + 1))
        .toSorted(),
    ).toEqual(["assets/index-1.js", "index.html", "main.js"]);
    expect(await Bun.file(join(dir, "assets", "index-1.js")).text()).toBe("console.log(1);\n");
    expect(await Bun.file(join(dir, "main.js")).text()).toBe("run();\n");
  });
});

describe("uploadPlan", () => {
  test("uploads only when the token, the org and the project are all set", () => {
    const full = { SENTRY_AUTH_TOKEN: "t", SENTRY_ORG: "o", SENTRY_PROJECT_APP: "p" };
    expect(uploadPlan(full, "SENTRY_PROJECT_APP")).toEqual({ upload: true, reason: "configured" });
    expect(uploadPlan({ ...full, SENTRY_AUTH_TOKEN: "" }, "SENTRY_PROJECT_APP")).toEqual({
      upload: false,
      reason: "skipped, not configured: SENTRY_AUTH_TOKEN",
    });
    expect(uploadPlan({}, "SENTRY_PROJECT_HOST").reason).toBe(
      "skipped, not configured: SENTRY_AUTH_TOKEN, SENTRY_ORG, SENTRY_PROJECT_HOST",
    );
  });
});
