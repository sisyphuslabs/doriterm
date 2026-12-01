import { expect, test } from "bun:test";
import { besideFile, isExternal, isMarkdown } from "./markdown-links.ts";
import { fenceLanguage, renderMarkdown } from "./markdown-render.ts";

test("raw HTML in a Markdown file is dropped, never parsed", async () => {
  const html = await renderMarkdown('before\n\n<script>alert(1)</script>\n\n<img src=x onerror="alert(1)">\n\nafter');
  expect(html).not.toContain("<script");
  expect(html).not.toContain("<img");
  expect(html).not.toContain("onerror");
  expect(html).toContain("after");
});

test("links and images with an unsafe protocol lose their target", async () => {
  const html = await renderMarkdown(
    "[a](javascript:alert(1)) ![b](data:image/png;base64,AAAA) [c](https://example.com)",
  );
  expect(html).not.toContain("javascript:");
  expect(html).not.toContain("data:image");
  expect(html).toContain('href="https://example.com"');
});

test("GitHub tables, task lists and fences render", async () => {
  const html = await renderMarkdown("| a | b |\n| - | - |\n| 1 | 2 |\n\n- [x] done\n\n```ts\nconst a = 1;\n```");
  expect(html).toContain('<table data-markdown="table">');
  expect(html).toContain('type="checkbox"');
  expect(html).toContain('data-markdown="code-block" data-language="ts"');
});

test("a mermaid fence becomes a diagram drawn by Pele in CSS-variable colours, its labels escaped", async () => {
  const html = await renderMarkdown('```mermaid\ngraph LR\n  A["<img src=x onerror=alert(1)>"] --> B[Deploy]\n```');
  expect(html).toContain("<svg");
  expect(html).toContain('class="pele');
  expect(html).toContain("var(--pele-fg");
  expect(html).toContain("Deploy");
  expect(html).not.toContain("<img");
});

test("a fence's language is Pierre's name for it, by extension or by name; anything else is text", () => {
  expect(["ts", "typescript", "TS", "json", "nonsense", undefined].map(fenceLanguage)).toEqual([
    "typescript",
    "typescript",
    "typescript",
    "json",
    "text",
    "text",
  ]);
});

test("a relative image or link is read from the Markdown file's own folder", () => {
  expect(besideFile("/srv/site/docs/README.md", "img/hero.png")).toBe("/srv/site/docs/img/hero.png");
  expect(besideFile("/srv/site/docs/README.md", "../hero.png?raw=1#top")).toBe("/srv/site/hero.png");
  expect(besideFile("~/site/README.md", "./a%20b.png")).toBe("~/site/a b.png");
  expect(besideFile("~/site/README.md", "/etc/logo.png")).toBe("/etc/logo.png");
});

test("Markdown files and outside links are told apart by name", () => {
  expect(["README.md", "notes.MARKDOWN", "page.mdx", "main.ts"].map(isMarkdown)).toEqual([true, true, true, false]);
  expect(["https://a.b", "mailto:x@y.z", "docs/a.md", "#top"].map(isExternal)).toEqual([true, true, false, false]);
});
