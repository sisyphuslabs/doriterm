import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "./fixtures.ts";
import { enterExplorer, explorerFiles, seedExplorer } from "./files-explorer-fixture.ts";

test.use({ serviceWorkers: "block" });

for (const width of [390, 900, 1440] as const) {
  test.describe(`viewport ${width}`, () => {
    test.use({
      viewport: { width, height: width === 390 ? 844 : 900 },
      hasTouch: width === 390,
      isMobile: width === 390,
    });
    for (const theme of ["day", "night"] as const) {
      test(`Files explorer ${width} ${theme}`, async ({ page }, info) => {
        const files = explorerFiles();
        try {
          await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
          await page.addInitScript(
            (chosen) => localStorage.setItem("doriface.appearance", JSON.stringify({ theme: chosen, custom: [] })),
            theme,
          );
          seedExplorer(files.folder);
          await enterExplorer(page);
          await page.evaluate(() => document.fonts.ready);
          const root = page.locator('section[data-pane-kind="files"]:visible');
          await expect(root).toBeVisible();
          const evidence = process.env["FILES_QA_DIR"] ?? info.outputPath("captures");
          mkdirSync(evidence, { recursive: true });
          await page.screenshot({ path: join(evidence, `files-${width}-${theme}.png`), animations: "disabled" });
          const layout = await root.evaluate((pane) => ({
            pane: { width: pane.clientWidth, scrollWidth: pane.scrollWidth },
            scrollers: [...pane.querySelectorAll<HTMLElement>("*")]
              .filter((node) => ["auto", "scroll"].includes(getComputedStyle(node).overflowY))
              .map((node) => ({
                slot: node.dataset["slot"] ?? node.getAttribute("role") ?? node.tagName,
                width: node.clientWidth,
                height: node.clientHeight,
                scrollWidth: node.scrollWidth,
                scrollHeight: node.scrollHeight,
              })),
          }));
          expect(layout.pane.scrollWidth).toBeLessThanOrEqual(layout.pane.width);
          writeFileSync(join(evidence, `files-${width}-${theme}.json`), JSON.stringify(layout, null, 2));
        } finally {
          files.dispose();
        }
      });
    }
  });
}
