import { mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setCoreDoc } from "./core-doc.ts";
import { expect, test } from "./fixtures.ts";

test.use({ serviceWorkers: "block" });

const layout = (props: Record<string, unknown>) => ({
  spaces: [
    {
      id: "spc-code",
      name: "code",
      folder: "",
      tabs: [
        {
          id: "tb-code",
          name: "big.ts",
          root: {
            id: "s-code",
            type: "row",
            children: [{ id: "p-code", type: "block", content: { mod: "doriterm.file", props } }],
          },
        },
      ],
    },
  ],
});

// #3195: an agent (the SDK) or a path:line link steers an open viewer through its pane's props, as another client writes them.
test("an open text viewer follows scroll.line, wrap and find as its props change", async ({ page }) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "viewer-props-")));
  const path = join(dir, "big.ts");
  const lines = Array.from({ length: 400 }, (_, at) => `export const step${at + 1} = ${at + 1};`);
  lines[299] = `export const needle = "${"long ".repeat(60)}";`;
  writeFileSync(path, lines.join("\n"));
  setCoreDoc("herdr-app", layout({ path }));

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const viewer = page.getByRole("region", { name: "big.ts viewer" });
  await expect(viewer.locator('[data-column-number="1"]')).toBeVisible({ timeout: 15_000 });
  await expect(viewer.locator('[data-column-number="250"]')).toHaveCount(0);

  setCoreDoc("herdr-app", layout({ path, scroll: { line: 250 } }));
  await expect(viewer.locator('[data-column-number="250"]')).toBeInViewport({ timeout: 10_000 });
  await expect(viewer.locator("[data-selected-line]").first()).toBeVisible();
  await expect(viewer.locator("[data-selected-line]")).toHaveCount(0, { timeout: 5_000 });

  setCoreDoc("herdr-app", layout({ path, scroll: { line: 250 }, wrap: true }));
  await expect(viewer.locator('[data-overflow="wrap"]').first()).toBeAttached();

  setCoreDoc("herdr-app", layout({ path, scroll: { line: 250 }, wrap: true, find: "needle" }));
  const panel = viewer.locator("[data-search-panel]");
  await expect(panel).toBeVisible();
  await expect(panel.getByRole("textbox").first()).toHaveValue("needle");
  await expect(viewer.locator('[data-column-number="300"]')).toBeInViewport();

  setCoreDoc("herdr-app", layout({ path, wrap: true }));
  await expect(panel).toHaveCount(0);
});
