import { describe, expect, test } from "bun:test";
import { entryTarget, folderPath } from "./phone-files-place.ts";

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
});
