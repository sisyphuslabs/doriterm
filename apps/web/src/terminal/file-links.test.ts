import { describe, expect, test } from "bun:test";
import { confirmed, FileChecks, fromFolder } from "./file-links.ts";
import type { TerminalLink } from "./links.ts";

test("a relative path is taken from the working folder, with . and .. resolved", () => {
  expect(fromFolder("src/deploy.ts", "/repo")).toBe("/repo/src/deploy.ts");
  expect(fromFolder("./a/./b.ts", "/repo/")).toBe("/repo/a/b.ts");
  expect(fromFolder("../up/c.md", "/repo/sub")).toBe("/repo/up/c.md");
  expect(fromFolder("a.ts", null)).toBeNull();
  expect(fromFolder("a.ts", "C:\\work")).toBeNull();
});

/** A check the test answers by hand, recording what it was asked. */
function manualCheck() {
  const asked: string[] = [];
  const answers = new Map<string, (file: boolean) => void>();
  const fails = new Map<string, (error: Error) => void>();
  const check = (path: string) =>
    new Promise<boolean>((resolve, reject) => {
      asked.push(path);
      answers.set(path, resolve);
      fails.set(path, reject);
    });
  return {
    asked,
    check,
    answer: (path: string, file: boolean) => answers.get(path)?.(file),
    fail: (path: string) => fails.get(path)?.(new Error("away")),
  };
}

describe("FileChecks", () => {
  test("asks once per path, remembers the answer, and shares a check in flight", async () => {
    const manual = manualCheck();
    const checks = new FileChecks(manual.check);
    const first = checks.ask("/r/a.ts");
    const second = checks.ask("/r/a.ts");
    expect(checks.known("/r/a.ts")).toBeUndefined();
    manual.answer("/r/a.ts", true);
    expect(await first).toBe(true);
    expect(await second).toBe(true);
    expect(checks.known("/r/a.ts")).toBe(true);
    expect(await checks.ask("/r/a.ts")).toBe(true);
    expect(manual.asked).toEqual(["/r/a.ts"]);
  });

  test("a failed check is not remembered, so the next look asks again", async () => {
    const manual = manualCheck();
    const checks = new FileChecks(manual.check);
    const first = checks.ask("/r/a.ts");
    manual.fail("/r/a.ts");
    expect(await first).toBe(false);
    expect(checks.known("/r/a.ts")).toBeUndefined();
    void checks.ask("/r/a.ts");
    expect(manual.asked).toEqual(["/r/a.ts", "/r/a.ts"]);
  });

  test("at most four checks run at once; past that it answers false without asking", async () => {
    const manual = manualCheck();
    const checks = new FileChecks(manual.check);
    for (const name of ["a", "b", "c", "d"]) void checks.ask(`/r/${name}`);
    expect(await checks.ask("/r/e")).toBe(false);
    expect(manual.asked).toEqual(["/r/a", "/r/b", "/r/c", "/r/d"]);
  });

  test("remembers at most 256 paths, forgetting the least recently read", async () => {
    const checks = new FileChecks(async () => true);
    await checks.ask("/r/0");
    for (let at = 1; at <= 256; at += 1) {
      // oxlint-disable-next-line no-await-in-loop -- one at a time, so each is remembered in order and none is past the in-flight bound
      await checks.ask(`/r/${at}`);
      if (at === 128) checks.known("/r/0");
    }
    expect(checks.known("/r/0")).toBe(true);
    expect(checks.known("/r/1")).toBeUndefined();
  });
});

const files = (exist: readonly string[]) => new FileChecks(async (path) => exist.includes(path));

describe("confirmed", () => {
  const relative: TerminalLink = {
    href: null,
    path: "src/a.ts",
    relative: true,
    line: 3,
    target: "src/a.ts:3",
    text: "src/a.ts:3",
    runs: [],
  };
  test("a relative path that is a file opens as its absolute path, keeping its line", async () => {
    const checks = files(["/repo/src/a.ts"]);
    const pending = confirmed(relative, "/repo", checks);
    expect(pending).toBeInstanceOf(Promise);
    expect(await pending).toMatchObject({ path: "/repo/src/a.ts", relative: false, line: 3 });
    expect(confirmed(relative, "/repo", checks)).toMatchObject({ path: "/repo/src/a.ts" });
  });

  test("a relative path that is no file, or with no folder to start from, is no link", async () => {
    const checks = files([]);
    expect(await confirmed(relative, "/repo", checks)).toBeNull();
    expect(confirmed(relative, "/repo", checks)).toBeNull();
    expect(confirmed(relative, null, checks)).toBeNull();
  });

  test("absolute paths and URLs pass as found, with nothing asked", () => {
    const checks = new FileChecks(() => {
      throw new Error("asked");
    });
    const absolute: TerminalLink = { href: null, path: "/tmp/x", target: "/tmp/x", text: "/tmp/x", runs: [] };
    const url: TerminalLink = { href: "https://e.com/", target: "https://e.com", text: "https://e.com", runs: [] };
    expect(confirmed(absolute, "/repo", checks)).toBe(absolute);
    expect(confirmed(url, "/repo", checks)).toBe(url);
    expect(confirmed(null, "/repo", checks)).toBeNull();
  });
});
