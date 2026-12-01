import { expect, test } from "bun:test";
import { languageOf, lineCount, lineEnding, markdownFacts } from "./text-facts.ts";

test("the first line break names the file's line ending", () => {
  expect(["a\nb\r\n", "a\r\nb\n", "a\rb", "one line"].map(lineEnding)).toEqual(["LF", "CRLF", "CR", "LF"]);
});

test("lines are counted as an editor numbers them", () => {
  expect(["", "a", "a\n", "a\nb", "a\r\nb\r\n"].map(lineCount)).toEqual([0, 1, 1, 2, 2]);
});

test("the footer names the file's language from its extension, plain text when unknown", () => {
  expect(["src/deploy.ts", "README.md", "run.sh", "data.json", "notes", "x.unknownext"].map(languageOf)).toEqual([
    "TypeScript",
    "Markdown",
    "Shell",
    "JSON",
    "Plain text",
    "Plain text",
  ]);
});

test("a Markdown footer counts words, headings, tables and fences, never what is inside a fence", () => {
  const text = "# Title\n\nTwo words.\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\n```ts\n# not a heading\n```\n\n## Next\n";
  expect(markdownFacts(text)).toEqual({ lines: 13, words: 8, headings: 2, tables: 1, codeBlocks: 1 });
});
