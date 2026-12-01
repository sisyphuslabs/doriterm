import { expect, test } from "bun:test";
import { FILE_CAP, fileOfRow, filesGroup, listFilesLine, parseListing } from "./palette-files.ts";

const root = { space: "website", machine: "build-box", dir: "~/website" };

test("listed files become Files rows, named by path, with their space and machine on the right", () => {
  const rows = filesGroup(root, ["src/deploy.ts", "docs/deploy-notes.md"]);
  expect(rows.map(({ label, hint, group }) => [group, label, hint])).toEqual([
    ["Files", "src/deploy.ts", "website \u00b7 build-box"],
    ["Files", "docs/deploy-notes.md", "website \u00b7 build-box"],
  ]);
  expect(fileOfRow(rows[0]?.id ?? "")).toBe("src/deploy.ts");
  expect(fileOfRow("agent:t1")).toBeNull();
});

test("with no listing (it failed, or no space folder) the group says a newer core finds files, disabled", () => {
  for (const rows of [filesGroup(root, null), filesGroup(null, null)]) {
    expect(rows.map(({ label, disabled, hint }) => [label, disabled, hint])).toEqual([
      ["Find files in this space", true, "Needs a newer core"],
    ]);
  }
});

test("the listing is git's own file list or find, never .git, and capped", () => {
  expect(listFilesLine()).toContain("git ls-files");
  expect(listFilesLine()).toContain("-not -path './.git/*'");
  expect(listFilesLine()).toContain(`head -n ${FILE_CAP}`);
  const many = Array.from({ length: FILE_CAP + 10 }, (_, index) => `f${index}`).join("\n");
  expect(parseListing(btoa(`${many}\n`))).toHaveLength(FILE_CAP);
  expect(parseListing(btoa("a.ts\n\nb.ts\n"))).toEqual(["a.ts", "b.ts"]);
});
