import { describe, expect, test } from "bun:test";
import { entryTarget, folderPath, homeShort, recentDetail } from "./phone-files-place.ts";

describe("what a phone Files row opens and where it reads", () => {
  test("a folder row opens the next folder, a file row the file, both from the space's folder", () => {
    expect(entryTarget("/", { name: "src", kind: "dir" })).toEqual({ folder: "/src" });
    expect(entryTarget("/src", { name: "lib", kind: "dir" })).toEqual({ folder: "/src/lib" });
    expect(entryTarget("/", { name: "README.md", kind: "file" })).toEqual({ file: "README.md" });
    expect(entryTarget("/src/lib", { name: "a.ts", kind: "file" })).toEqual({ file: "src/lib/a.ts" });
  });

  test("the folder hc reads is the space's folder itself at /, else the folder under it", () => {
    expect(folderPath("/home/me/website", "/")).toBe("/home/me/website");
    expect(folderPath("/home/me/website/", "/src")).toBe("/home/me/website/src");
  });

  test("a path under the machine's home reads as ~/..., anything else and an unknown home as it is", () => {
    expect(homeShort("/home/me/website", ["/home/me"])).toBe("~/website");
    expect(homeShort("/home/me", ["/home/me/"])).toBe("~");
    expect(homeShort("/home/meow/x", ["/home/me"])).toBe("/home/meow/x");
    expect(homeShort("/srv/site", [])).toBe("/srv/site");
    // A home behind a symlink: the folder a terminal reports is the resolved one.
    expect(homeShort("/private/tmp/h/site", ["/tmp/h", "/private/tmp/h"])).toBe("~/site");
  });

  test("the recent card says the file's change and when it was written, and leaves out what is not known", () => {
    const now = Date.UTC(2026, 11, 1, 12, 0);
    expect(recentDetail("modified", now - 2 * 60_000, now)).toBe("Modified 2m ago · opened last in Files");
    expect(recentDetail(undefined, now - 3 * 3_600_000, now)).toBe("Edited 3h ago · opened last in Files");
    expect(recentDetail("deleted", null, now)).toBe("Deleted · opened last in Files");
    expect(recentDetail(undefined, null, now)).toBe("Opened last in Files");
  });
});
