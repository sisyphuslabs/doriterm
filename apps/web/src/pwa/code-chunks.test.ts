import { expect, test } from "bun:test";
import { isCodeChunk, isCodeChunkUrl } from "./code-chunks.ts";

const at = (path: string) => `/repo/node_modules/.bun/x/node_modules/${path}`;
const chunk = (moduleIds: readonly string[], facadeModuleId: string | null = null) => ({ facadeModuleId, moduleIds });

test("a chunk of grammars, themes or optional engines only is a code chunk, a shared grammar included", () => {
  expect(isCodeChunk(chunk([at("@shikijs/langs/dist/typescript.mjs")]))).toBe(true);
  expect(isCodeChunk(chunk([at("@shikijs/langs/dist/cpp.mjs"), at("@shikijs/langs/dist/c.mjs")]))).toBe(true);
  expect(isCodeChunk(chunk([at("@shikijs/themes/dist/nord.mjs")]))).toBe(true);
  const engine = at("@pierre/diffs/dist/highlighter/backends/highlights.js");
  expect(isCodeChunk(chunk([engine, at("@pierre/diffs/dist/highlighter/highlights-stream.js")], engine))).toBe(true);
});

test("the viewer's own core, and any chunk mixing it in, stays in the precache", () => {
  expect(isCodeChunk(chunk([at("@shikijs/core/dist/index.mjs")]))).toBe(false);
  expect(isCodeChunk(chunk([at("@shikijs/langs/dist/json.mjs"), "/repo/apps/web/src/code/code-file.tsx"]))).toBe(false);
  expect(isCodeChunk(chunk([at("@pierre/diffs/dist/highlighter/backends/highlights.js")]))).toBe(false);
  expect(isCodeChunk(chunk([]))).toBe(false);
});

test("only this origin's code chunks are served from their cache", () => {
  expect(isCodeChunkUrl(new URL("https://app.doriterm.com/assets/code/cpp-1a2b.js"))).toBe(true);
  expect(isCodeChunkUrl(new URL("https://app.doriterm.com/assets/index-1a2b.js"))).toBe(false);
});
