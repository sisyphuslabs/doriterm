import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { setCoreDoc } from "./core-doc.ts";
import { expect } from "./fixtures.ts";
import { LAYOUT_DOC } from "./layout-doc.ts";

/** Synthetic files on the test cores' shared host; each core still resolves its own `on` target. */
export function explorerFiles() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "files-explorer-")));
  const folder = join(dir, "workspace", "products", "doriterm", "apps", "web");
  mkdirSync(join(folder, "src"), { recursive: true });
  writeFileSync(join(folder, "README.md"), "Files Explorer test document\n");
  writeFileSync(join(folder, "src", "app.ts"), "export const app = true;\n");
  writeFileSync(join(folder, "package.json"), '{"name":"explorer-demo"}\n');
  return { folder, dispose: () => rmSync(dir, { recursive: true }) };
}

export function seedExplorer(folder: string, props: Readonly<Record<string, unknown>> = {}, machine?: string): void {
  setCoreDoc(
    LAYOUT_DOC,
    {
      spaces: [
        {
          id: "spc-explorer",
          name: "Explorer",
          folder,
          tabs: [
            {
              id: "tb-explorer",
              name: "Files",
              root: {
                id: "tb-explorer",
                type: "row",
                children: [
                  { id: "p-files", type: "block", content: { mod: "doriterm.files", props: { folder, ...props } } },
                ],
              },
            },
          ],
        },
      ],
    },
    machine,
  );
}

export async function enterExplorer(page: Page): Promise<void> {
  const phone = (page.viewportSize()?.width ?? 1440) < 640;
  await page.goto(phone ? "/?v=spaces&s=space%3Aspc-explorer" : "/");
  if (phone) {
    const tab = page.locator("[data-tab-map]").filter({ hasText: "Files" });
    await expect(tab).toBeVisible();
    await tab.getByRole("button", { name: /Files/ }).first().click();
  }
  await expect(page.getByRole("treeitem", { name: "README.md", exact: true })).toBeVisible();
}
