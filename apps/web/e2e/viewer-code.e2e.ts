import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import type { Page } from "@playwright/test";
import { expect, openNewTerminal, test } from "./fixtures.ts";

test.use({ serviceWorkers: "block" });

// Mockup 01's file, so the capture can be laid beside it.
const DEPLOY = `import { connect } from "./sdk"

export async function deploy(env) {
  const dt = connect()
  const box = await dt.machines.get("build-box")
  // run the release on the build box
  await box.exec(\`./release \${env}\`)
}
`;

// A 2x2 PNG, so the preview can prove it read an image beside the file from the machine.
const PIXELS = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEklEQVR4nGPQi92vF7ufAUIBACHiBSlun0OBAAAAAElFTkSuQmCC",
  "base64",
);

const README = `# Release notes

Some **bold** text, a [web link](https://example.com) and a [trap](javascript:window.__ran=true).

| Step | Machine |
| ---- | ------- |
| build | build-box |

- [x] tests pass

![pixels](img/dot.png)

<script>window.__ran = true</script>

\`\`\`ts
export const answer = 42;
\`\`\`
`;

function space(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "viewer-code-")));
  mkdirSync(join(dir, "src"));
  mkdirSync(join(dir, "img"));
  writeFileSync(join(dir, "src", "deploy.ts"), DEPLOY);
  writeFileSync(join(dir, "README.md"), README);
  writeFileSync(join(dir, "img", "dot.png"), PIXELS);
  return dir;
}

async function openFromFiles(page: Page, dir: string, folder: string | null, file: string) {
  const terminal = await openNewTerminal(page);
  await terminal.getByRole("textbox").focus();
  await page.keyboard.type(`cd '${dir}'`);
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Show inspector" }).click();
  const tree = page.getByRole("tree", { name: `Files in ${basename(dir)}` });
  await expect(tree).toBeVisible({ timeout: 15_000 });
  if (folder !== null) await tree.getByRole("treeitem", { name: folder }).click();
  await tree.getByRole("treeitem", { name: file }).click();
}

test("a code file is highlighted by Pierre in the theme's colours, with numbered lines (mockup 01)", async ({
  page,
}, info) => {
  const dir = space();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() =>
    localStorage.setItem("doriface.appearance", JSON.stringify({ theme: "night", custom: [] })),
  );
  await page.goto("/");
  await openFromFiles(page, dir, "src", "deploy.ts");

  const viewer = page.getByRole("region", { name: "deploy.ts viewer" });
  const text = viewer.locator('[data-slot="viewer-text"]');
  await expect(text).toContainText("run the release on the build box", { timeout: 15_000 });
  await expect(viewer.locator('[data-column-number="1"]')).toBeVisible();
  await expect(viewer.locator('[data-column-number="8"]')).toBeVisible();

  const colours = await text.evaluate((root) => {
    const spans: Element[] = [];
    const walk = (node: Element | ShadowRoot) => {
      for (const child of node.children) {
        if (child.tagName === "SPAN" && child.children.length === 0) spans.push(child);
        if (child.shadowRoot !== null) walk(child.shadowRoot);
        walk(child);
      }
    };
    walk(root);
    const of = (word: string) => {
      const span = spans.find((one) => (one.textContent ?? "").trim().includes(word));
      return span === undefined ? null : getComputedStyle(span).color;
    };
    const term = getComputedStyle(document.documentElement);
    const rgb = (value: string) => {
      const probe = root.ownerDocument.createElement("span");
      probe.style.color = value;
      root.ownerDocument.body.append(probe);
      const colour = getComputedStyle(probe).color;
      probe.remove();
      return colour;
    };
    return {
      keyword: of("export"),
      blue: rgb(term.getPropertyValue("--term-color-4")),
      comment: of("run the release on the build box"),
      faint: rgb(term.getPropertyValue("--term-faint")),
      font: getComputedStyle(spans[0] ?? root).fontFamily,
    };
  });
  expect(colours.keyword).toBe(colours.blue);
  expect(colours.comment).toBe(colours.faint);
  expect(colours.font).toContain("JetBrains Mono");

  await page.addStyleTag({ content: "*{caret-color:transparent!important}" });
  await page.screenshot({ path: info.outputPath("viewer-code-1440-night.png") });
});

test("a Markdown file opens rendered by Pierre's Words and safe, with Pierre's highlighted fences and a Source view", async ({
  page,
}, info) => {
  const dir = space();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await openFromFiles(page, dir, null, "README.md");

  const viewer = page.getByRole("region", { name: "README.md viewer" });
  const preview = viewer.locator('[data-slot="viewer-markdown"]');
  await expect(preview.getByRole("heading", { level: 1, name: "Release notes" })).toBeVisible({ timeout: 15_000 });
  await expect(preview.getByRole("cell", { name: "build-box" })).toBeVisible();
  await expect(preview.getByRole("checkbox")).toBeChecked();
  await expect(preview.getByRole("link", { name: "web link" })).toHaveAttribute("href", "https://example.com");
  const trap = preview.getByText("trap", { exact: true });
  await expect(trap).toBeVisible();
  expect(await trap.evaluate((link) => link.getAttribute("href"))).toBeNull();
  await trap.click();
  await expect(preview).not.toContainText("window.__ran");
  await expect(preview.locator("script")).toHaveCount(0);
  expect(await page.evaluate(() => Reflect.get(window, "__ran"))).toBeUndefined();
  await expect
    .poll(() => preview.getByRole("img", { name: "pixels" }).evaluate((image: HTMLImageElement) => image.naturalWidth))
    .toBe(2);
  await expect(preview.locator('[data-markdown="code-block"]')).toContainText("export const answer = 42;");
  await expect(preview.locator('[data-markdown="code-header"]')).toContainText("ts");

  await page.screenshot({ path: info.outputPath("viewer-markdown-1440.png") });
  await viewer.getByRole("button", { name: "Source" }).click();
  await expect(viewer.getByRole("button", { name: "Source" })).toHaveAttribute("aria-pressed", "true");
  await expect(viewer.locator('[data-slot="viewer-text"]')).toContainText("# Release notes");
  await expect(viewer.locator('[data-column-number="1"]')).toBeVisible();
});
