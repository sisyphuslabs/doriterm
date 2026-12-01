import { expect, test } from "bun:test";
import { crumbsOf } from "./viewer-place.ts";

test("a file under the space root shows the folders between them, then its name", () => {
  expect(crumbsOf("/home/me/website/src/deploy.ts", "/home/me/website")).toEqual({
    folders: ["src"],
    name: "deploy.ts",
  });
  expect(crumbsOf("/home/me/website/README.md", "/home/me/website/")).toEqual({ folders: [], name: "README.md" });
});

test("a file outside the root, or a root that only shares a prefix, keeps the full path", () => {
  expect(crumbsOf("/tmp/notes.md", "/home/me/website")).toBeNull();
  expect(crumbsOf("/home/me/website-old/a.ts", "/home/me/website")).toBeNull();
  expect(crumbsOf("/home/me/website", "/home/me/website")).toBeNull();
});
