// `bun tools/check-loc.ts [folder]` (default: this folder). Fails when a hand-written source
// file holds more than 250 code lines: lines with at least one character of code. Blank lines and
// comments do not count; generated code under __generated__ is exempt.
import { Glob } from "bun";
import { join } from "node:path";
import ts from "typescript";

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

// A line is code when a token of the parsed file has a non-blank character on it. Comments are
// trivia, not tokens, so they never count; a regex, a string or a template is one token, whatever
// slashes, stars or quotes it holds. JSDoc is parsed into nodes of its own and skipped like any
// other comment.
const isJsDoc = (node: ts.Node): boolean =>
  node.kind >= ts.SyntaxKind.FirstJSDocNode && node.kind <= ts.SyntaxKind.LastJSDocNode;

/** Counts the lines that hold code, from the tokens the TypeScript parser reads. */
export const codeLines = (source: string): number => {
  const file = ts.createSourceFile("count.ts", source, ts.ScriptTarget.Latest, true);
  const code = new Set<number>();
  const mark = (start: number, end: number): void => {
    const lines = source.slice(start, end).split("\n");
    const first = file.getLineAndCharacterOfPosition(start).line;
    lines.forEach((text, at) => {
      if (text.trim() !== "") code.add(first + at);
    });
  };
  const visit = (node: ts.Node): void => {
    if (isJsDoc(node)) return;
    const children = node.getChildren(file);
    if (children.length === 0) mark(node.getStart(file), node.getEnd());
    else children.forEach(visit);
  };
  visit(file);
  return code.size;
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
