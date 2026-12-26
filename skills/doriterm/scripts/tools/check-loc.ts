// `bun tools/check-loc.ts [folder]` (default: this folder). Fails when a hand-written source
// file holds more than 250 code lines: lines with at least one character of code. Blank lines and
// comments do not count; generated code under __generated__ is exempt.
import { Glob } from "bun";
import { join } from "node:path";
import { parseSync } from "oxc-parser";

const LIMIT = 250;
const PATTERNS = [
  "sdk.ts",
  "herdr-bunshin.ts",
  "cli.ts",
  "src/**/*.ts",
  "surface/**/*.ts",
  "endpoint/**/*.ts",
  "examples/**/*.ts",
  "tools/**/*.ts",
  "tests/**/*.ts",
];

/** Mask only parser-recognized comments, preserving every line boundary and literal. */
export const codeLines = (source: string): number => {
  const { comments, errors } = parseSync("count.ts", source);
  if (errors.length > 0) throw new Error(errors.map((error) => error.message).join("\n"));
  const parts: string[] = [];
  let cursor = 0;
  for (const { start, end } of comments) {
    parts.push(source.slice(cursor, start), source.slice(start, end).replace(/[^\n]/g, ""));
    cursor = end;
  }
  parts.push(source.slice(cursor));
  return parts
    .join("")
    .split("\n")
    .filter((line) => line.trim() !== "").length;
};

if (import.meta.main) {
  const root = process.argv[2] ?? ".";
  const files = (
    await Promise.all(PATTERNS.map((pattern) => Array.fromAsync(new Glob(pattern).scan(root))))
  )
    .flat()
    .filter((file) => !file.includes("__generated__"));
  const over = (
    await Promise.all(
      files.map(async (file) => ({
        file,
        lines: codeLines(await Bun.file(join(root, file)).text()),
      })),
    )
  ).filter((each) => each.lines > LIMIT);
  for (const each of over) {
    console.error(`${each.file}: ${each.lines} code lines (limit ${LIMIT})`);
  }
  if (over.length > 0) process.exit(1);
  console.log(`${files.length} files within ${LIMIT} code lines`);
}
