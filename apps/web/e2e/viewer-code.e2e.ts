import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import type { Locator, Page } from "@playwright/test";
import { expect, openNewTerminal, test } from "./fixtures.ts";

test.use({ serviceWorkers: "block" });

// Vite preview does not serve Workers' _headers. Exercise the shipped style policy without
// replacing the document response (Chromium would then refuse the fixture's loopback socket).
const hostedStyle = readFileSync(new URL("../public/_headers", import.meta.url), "utf8").match(
  /;\s*(style-src [^;\n]+)/,
)?.[1];

async function applyHostedStyles(page: Page): Promise<void> {
  if (hostedStyle === undefined) throw new Error("No hosted style-src policy");
  await page.evaluate((content) => {
    const policy = document.createElement("meta");
    policy.httpEquiv = "Content-Security-Policy";
    policy.content = content;
    document.head.append(policy);
  }, hostedStyle);
}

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

Some **bold** text, a [web link](https://example.com), a [file link](notes.md) and a [trap](javascript:window.__ran=true).

| Step | Machine |
| ---- | ------- |
| build | build-box |

- [x] tests pass

![broken](img/diagram%ZZ.png)

![pixels](img/dot.png)

<script>window.__ran = true</script>

\`\`\`ts
export const answer = 42;
\`\`\`

\`\`\`mermaid
graph LR
  build --> deploy
\`\`\`
`;

const DIAGRAM = `# Platform

\`\`\`mermaid
flowchart LR
  subgraph EDGE["Public edge"]
    WAF["WAF"]
  end
  APP["App"] -- "HTTPS" --> WAF --> API["API"]
\`\`\`
`;

function space(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "viewer-code-")));
  mkdirSync(join(dir, "src"));
  mkdirSync(join(dir, "img"));
  writeFileSync(join(dir, "src", "deploy.ts"), DEPLOY);
  writeFileSync(join(dir, "README.md"), README);
  writeFileSync(join(dir, "DIAGRAM.md"), DIAGRAM);
  writeFileSync(join(dir, "img", "dot.png"), PIXELS);
  return dir;
}

type Rgb = readonly [number, number, number];
type Syntax = {
  readonly words: Readonly<Record<string, Rgb | null>>;
  readonly tokens: Readonly<Record<"keyword" | "string" | "function" | "constant" | "comment", Rgb>>;
  readonly background: Rgb;
  readonly font: string;
};

/** The drawn colour of each word in Pierre's rows, our resolved token colours, and the background they sit on, as sRGB. */
const syntaxOf = (root: Locator, words: readonly string[]): Promise<Syntax> =>
  root.evaluate((element, wanted) => {
    const canvas = element.ownerDocument.createElement("canvas").getContext("2d", { willReadFrequently: true });
    if (canvas === null) throw new Error("no canvas");
    const rgb = (colour: string): [number, number, number] => {
      canvas.clearRect(0, 0, 1, 1);
      canvas.fillStyle = colour;
      canvas.fillRect(0, 0, 1, 1);
      const [r = 0, g = 0, b = 0] = canvas.getImageData(0, 0, 1, 1).data;
      return [r, g, b];
    };
    const spans: Element[] = [];
    const walk = (node: Element | ShadowRoot) => {
      for (const child of node.children) {
        if (child.tagName === "SPAN" && child.children.length === 0) spans.push(child);
        if (child.shadowRoot !== null) walk(child.shadowRoot);
        walk(child);
      }
    };
    walk(element);
    const code = element.querySelector(".dt-code") ?? element.closest(".dt-code") ?? element;
    const token = (name: string): [number, number, number] => {
      const probe = element.ownerDocument.createElement("span");
      probe.style.color = `var(--dt-code-token-${name})`;
      code.append(probe);
      const colour = rgb(getComputedStyle(probe).color);
      probe.remove();
      return colour;
    };
    return {
      words: Object.fromEntries(
        wanted.map((word) => {
          const span = spans.find((one) => (one.textContent ?? "").trim() === word);
          return [word, span === undefined ? null : rgb(getComputedStyle(span).color)];
        }),
      ),
      tokens: {
        keyword: token("keyword"),
        string: token("string-expression"),
        function: token("function"),
        constant: token("constant"),
        comment: token("comment"),
      },
      background: rgb(getComputedStyle(code).getPropertyValue("--dt-code-background").trim() || "#000"),
      font: getComputedStyle(spans[0] ?? element).fontFamily,
    };
  }, words);

const linear = (value: number): number => {
  const channel = value / 255;
  return channel <= 0.039_28 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
};
const luminance = ([r, g, b]: Rgb): number => 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
const contrast = (a: Rgb, b: Rgb): number => {
  const [high, low] = [luminance(a), luminance(b)].toSorted((x, y) => y - x);
  return ((high ?? 0) + 0.05) / ((low ?? 0) + 0.05);
};

/** Pierre's rows use our token colours, every one readable on the card and each hue its own (mockup 01). */
function expectReadableSyntax(syntax: Syntax): void {
  const { tokens, background } = syntax;
  for (const [name, colour] of Object.entries(tokens))
    expect(
      contrast(colour, background),
      `${name} ${colour.join(",")} on ${background.join(",")}`,
    ).toBeGreaterThanOrEqual(4.5);
  const hues = [tokens.keyword, tokens.string, tokens.function, tokens.constant].map((colour) => colour.join(","));
  expect(new Set(hues).size).toBe(4);
  expect(syntax.font).toContain("JetBrains Mono");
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
  await applyHostedStyles(page);
  await openFromFiles(page, dir, "src", "deploy.ts");

  const viewer = page.getByRole("region", { name: "deploy.ts viewer" });
  const text = viewer.locator('[data-slot="viewer-text"]');
  await expect(text).toContainText("run the release on the build box", { timeout: 15_000 });
  await expect(viewer.locator('[data-column-number="1"]')).toBeVisible();
  await expect(viewer.locator('[data-column-number="8"]')).toBeVisible();
  await expect(viewer.locator('[data-column-number="9"]')).toHaveCount(0);

  const footer = viewer.locator('[data-slot="viewer-footer"]');
  await Promise.all(["TypeScript", "UTF-8", "LF", "8 lines"].map((fact) => expect(footer).toContainText(fact)));
  const wrap = viewer.getByRole("button", { name: "Wrap lines" });
  await expect(wrap).toHaveAttribute("aria-pressed", "false");
  await wrap.click();
  await expect(wrap).toHaveAttribute("aria-pressed", "true");
  await expect(viewer.locator('[data-overflow="wrap"]').first()).toBeAttached();
  await wrap.click();
  await expect(wrap).toHaveAttribute("aria-pressed", "false");

  const syntax = await syntaxOf(text, ["export", "// run the release on the build box"]);
  expect(syntax.words["export"]).toEqual(syntax.tokens.keyword);
  expect(syntax.words["// run the release on the build box"]).toEqual(syntax.tokens.comment);
  expectReadableSyntax(syntax);

  await page.screenshot({ path: info.outputPath("viewer-code-1440-night.png"), caret: "hide" });
});

for (const theme of ["night", "day"]) {
  test(`a Mermaid diagram's boxes keep a visible edge and readable labels in ${theme}`, async ({ page }, info) => {
    const dir = space();
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.addInitScript(
      (id) => localStorage.setItem("doriface.appearance", JSON.stringify({ theme: id, custom: [] })),
      theme,
    );
    await page.goto("/");
    await openFromFiles(page, dir, null, "DIAGRAM.md");

    const diagram = page.getByRole("region", { name: "DIAGRAM.md viewer" }).locator("svg.pele");
    await expect(diagram).toContainText("WAF", { timeout: 15_000 });
    // A box's edge is drawn over the page; its label over the box. Both are flattened as the screen shows them.
    const paint = await diagram.evaluate((svg) => {
      const canvas = svg.ownerDocument.createElement("canvas").getContext("2d", { willReadFrequently: true });
      const box = svg.querySelector(".pele-node rect");
      const group = svg.querySelector(".pele-cluster rect");
      const label = svg.querySelector(".pele-node text");
      if (canvas === null || box === null || group === null || label === null) throw new Error("no diagram box");
      let surface: Element | null = svg;
      while (surface !== null && getComputedStyle(surface).backgroundColor === "rgba(0, 0, 0, 0)") {
        surface = surface.parentElement;
      }
      if (surface === null) throw new Error("no opaque background");
      const under = getComputedStyle(surface).backgroundColor;
      const flat = (...layers: string[]): [number, number, number] => {
        canvas.clearRect(0, 0, 1, 1);
        for (const layer of layers) {
          canvas.fillStyle = layer;
          canvas.fillRect(0, 0, 1, 1);
        }
        const [r = 0, g = 0, b = 0] = canvas.getImageData(0, 0, 1, 1).data;
        return [r, g, b];
      };
      const { fill, stroke } = getComputedStyle(box);
      return {
        page: flat(under),
        box: flat(under, fill),
        edge: flat(under, stroke),
        groupEdge: flat(under, getComputedStyle(group).stroke),
        label: flat(under, fill, getComputedStyle(label).fill),
      };
    });
    await page.screenshot({ path: info.outputPath(`viewer-mermaid-1440-${theme}.png`) });
    expect(contrast(paint.edge, paint.page), "node outline").toBeGreaterThanOrEqual(3);
    expect(contrast(paint.groupEdge, paint.page), "subgraph outline").toBeGreaterThanOrEqual(3);
    expect(contrast(paint.label, paint.box), `label on box ${paint.box.join(",")}`).toBeGreaterThanOrEqual(4.5);
  });
}

test("a Markdown file opens rendered by Pierre's Words and safe, with Pierre's highlighted fences and a Source view", async ({
  page,
}, info) => {
  const errors: Error[] = [];
  page.on("pageerror", (error) => errors.push(error));
  const dir = space();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await openFromFiles(page, dir, null, "README.md");

  const viewer = page.getByRole("region", { name: "README.md viewer" });
  const preview = viewer.locator('[data-slot="viewer-markdown"]');
  await expect(preview.getByRole("heading", { level: 1, name: "Release notes" })).toBeVisible({ timeout: 15_000 });
  await expect(preview.getByRole("cell", { name: "build-box" })).toBeVisible();
  await expect(preview.getByRole("checkbox")).toBeChecked();
  const external = preview.getByRole("link", { name: "web link" });
  await expect(external).toHaveAttribute("href", "https://example.com");
  const original = page.url();
  const opened = await page.evaluateHandle(() => {
    const links: string[] = [];
    window.open = (url) => {
      links.push(String(url));
      return null;
    };
    return links;
  });
  await external.press("Enter");
  await external.click();
  await preview.getByRole("link", { name: "file link" }).press("Enter");
  expect(await opened.jsonValue()).toEqual(["https://example.com", "https://example.com"]);
  expect(page.url()).toBe(original);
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
  await expect(preview.getByAltText("broken")).not.toHaveAttribute("src");
  expect(errors.map((error) => error.message)).toEqual([]);
  const fence = preview.locator('[data-markdown="code-block"]').filter({ hasText: "export const answer" });
  await expect(fence).toContainText("export const answer = 42;");
  await expect(fence.locator('[data-markdown="code-header"]')).toContainText("ts");
  await expect(fence.locator('[data-column-number="1"]')).toBeVisible();
  await expect(preview.locator("svg.pele")).toBeVisible();
  await expect(preview.locator("svg.pele")).toContainText("deploy");
  const syntax = await syntaxOf(fence, ["export"]);
  expect(syntax.words["export"]).toEqual(syntax.tokens.keyword);
  expectReadableSyntax(syntax);
  if (info.project.name === "chromium") {
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    await fence.getByRole("button", { name: "Copy code" }).click();
    await expect(fence.getByRole("button", { name: "Copy code" })).toHaveText("Copied");
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("export const answer = 42;");
  }

  const footer = viewer.locator('[data-slot="viewer-footer"]');
  await Promise.all(
    ["Markdown", "1 heading", "1 table", "2 code blocks"].map((fact) => expect(footer).toContainText(fact)),
  );
  await page.screenshot({ path: info.outputPath("viewer-markdown-1440.png") });
  // The page keeps its reading measure (#1529) until the person asks for the pane's width, and the choice is the pane's.
  // Zoomed, the pane is wider than the measure, so the difference shows.
  const frame = viewer.locator("xpath=ancestor::*[.//button[@aria-label='Zoom pane']][1]");
  await frame.getByRole("button", { name: "Zoom pane" }).click();
  await viewer.getByRole("button", { name: "Preview" }).click();
  const prose = preview.locator(".dt-markdown");
  const fullWidth = viewer.getByRole("button", { name: "Full width" });
  const measure = () => prose.evaluate((element) => [getComputedStyle(element).maxWidth, element.clientWidth] as const);
  await expect(fullWidth).toHaveAttribute("aria-pressed", "false");
  const [narrowMax, narrow] = await measure();
  expect(narrowMax).not.toBe("none");
  expect(narrow).toBeLessThan(560);
  await page.screenshot({ path: info.outputPath("viewer-markdown-measure-1440.png") });
  await fullWidth.click();
  await expect(fullWidth).toHaveAttribute("aria-pressed", "true");
  await expect.poll(async () => (await measure())[0]).toBe("none");
  expect((await measure())[1]).toBeGreaterThan(narrow * 1.5);
  await page.screenshot({ path: info.outputPath("viewer-markdown-full-width-1440.png") });
  await frame.getByRole("button", { name: "Show every pane" }).click();
  await viewer.getByRole("button", { name: "Split" }).click();
  await expect(fullWidth).toHaveAttribute("aria-pressed", "true");
  // The choice lives in the pane's props, so a reload brings the page back as wide as it was left.
  await page.reload();
  await expect(preview.getByRole("heading", { level: 1, name: "Release notes" })).toBeVisible({ timeout: 15_000 });
  await expect(fullWidth).toHaveAttribute("aria-pressed", "true");
  await expect.poll(async () => (await measure())[0]).toBe("none");
  // The view mode is the open viewer's alone, so the reloaded pane opens on its default again.
  await viewer.getByRole("button", { name: "Split" }).click();
  await fullWidth.click();
  await expect(fullWidth).toHaveAttribute("aria-pressed", "false");
  await expect.poll(async () => (await measure())[0]).not.toBe("none");
  await expect(viewer.locator('[data-slot="viewer-text"]')).toContainText("# Release notes");
  await expect(preview.getByRole("heading", { level: 1, name: "Release notes" })).toBeVisible();
  const header = viewer.locator('[data-slot="viewer-header"]');
  const edge = await header.evaluate((element) => element.getBoundingClientRect().right);
  const controls = ["Preview", "Full width", "Wrap lines", "Copy file"];
  const boxes = await Promise.all(
    controls.map((name) => viewer.getByRole("button", { name, exact: true }).boundingBox()),
  );
  boxes.forEach((box, at) =>
    expect(
      box === null ? Number.POSITIVE_INFINITY : box.x + box.width,
      `${controls[at]} inside the header`,
    ).toBeLessThanOrEqual(edge),
  );
  await page.screenshot({ path: info.outputPath("viewer-markdown-split-1440.png") });
  await viewer.getByRole("button", { name: "Source" }).click();
  await expect(viewer.getByRole("button", { name: "Source" })).toHaveAttribute("aria-pressed", "true");
  await expect(viewer.locator('[data-slot="viewer-text"]')).toContainText("# Release notes");
  await expect(viewer.locator('[data-column-number="1"]')).toBeVisible();
});
