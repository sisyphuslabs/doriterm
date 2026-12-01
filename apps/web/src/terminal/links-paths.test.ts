import { describe, expect, test } from "bun:test";
import { type CellSource, linkAt, pathsIn } from "./links.ts";

const found = (text: string) => pathsIn(text).map(({ url, line, relative }) => ({ url, line, relative }));

describe("pathsIn", () => {
  test("absolute and home paths after a space or a quote; a URL's own path and trailing punctuation are not", () => {
    expect(pathsIn("wrote /tmp/out.png and ~/notes.md.").map((span) => span.url)).toEqual(["/tmp/out.png", "~/notes.md"]);
    expect(pathsIn("see https://example.com/a/b now")).toEqual([]);
    expect(pathsIn("/ alone")).toEqual([]);
  });

  test("relative paths, with ./ and ../ or a folder or an extension, are found and marked relative", () => {
    expect(found("M src/deploy.ts ./a/b.ts ../up/c.md deploy.ts")).toEqual([
      { url: "src/deploy.ts", line: undefined, relative: true },
      { url: "./a/b.ts", line: undefined, relative: true },
      { url: "../up/c.md", line: undefined, relative: true },
      { url: "deploy.ts", line: undefined, relative: true },
    ]);
  });

  test("path:line and path:line:col give the path and its line; the span covers the place", () => {
    expect(found("a/b.ts:12:3 error, /x/y.rs:7: warning")).toEqual([
      { url: "a/b.ts", line: 12, relative: true },
      { url: "/x/y.rs", line: 7, relative: false },
    ]);
    expect(pathsIn("at a/b.ts:12:3")[0]).toMatchObject({ start: 3, end: 14 });
    expect(found("src/a.ts: bad")).toEqual([{ url: "src/a.ts", line: undefined, relative: true }]);
  });

  test("prose, numbers, versions, folders and URLs are not paths", () => {
    expect(pathsIn("hello world 1.2.3 v2.0 done. 3.14 src/ e.g")).toEqual([]);
    expect(pathsIn("open https://example.com/src/deploy.ts now")).toEqual([]);
    expect(pathsIn("mailto:me@example.com")).toEqual([]);
  });
});

describe("linkAt for a file path", () => {
  const core = (text: string): CellSource => ({
    getScrollbackCount: () => 0,
    getRows: () => 1,
    getCols: () => text.length,
    getCell: (_row, col) => ({ char: text.codePointAt(col) ?? 32 }),
    getScrollbackCell: () => ({ char: 32 }),
    getScrollbackLineLen: () => 0,
  });

  test("a relative path with a place opens its path at that line, underlined whole", () => {
    expect(linkAt(core("x src/deploy.ts:3 y"), { row: 0, col: 6 })).toEqual({
      href: null,
      path: "src/deploy.ts",
      relative: true,
      line: 3,
      target: "src/deploy.ts:3",
      text: "src/deploy.ts:3",
      runs: [{ row: 0, start: 2, end: 17 }],
    });
  });

  test("an absolute path is not relative and names no line", () => {
    expect(linkAt(core("/tmp/a.txt"), { row: 0, col: 1 })).toEqual({
      href: null,
      path: "/tmp/a.txt",
      target: "/tmp/a.txt",
      text: "/tmp/a.txt",
      runs: [{ row: 0, start: 0, end: 10 }],
    });
  });
});
