import { LAYOUT_DOC, tabsOf } from "@doriface/protocol/layout";
import { isJsonObject } from "@doriface/protocol";
import { startShell } from "./agents.ts";
import { getCoreDoc } from "./core-doc.ts";
import { expect, pressNewTab, test } from "./fixtures.ts";
import { seedLayout } from "./layout-doc.ts";
import { pressShortcut } from "./platform-keys.ts";
import { domOrder, tabs } from "./tab-strip.ts";

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 }, macPage: true });

for (const entry of ["plus", "Cmd+T", "palette", "browser", "devices"] as const) {
  test(`${entry} appends a selected tab after A, B, C while A is focused (#3424)`, async ({ page }, info) => {
    if (entry === "browser") {
      // Expose the desktop-only menu; this spec tests real layout writes, not native web-view rendering.
      await page.addInitScript(() => {
        Object.assign(window, {
          doriface: {
            browser: {
              show: () => Promise.resolve(),
              hide: () => Promise.resolve(),
              close: () => Promise.resolve(),
              command: () => Promise.resolve(),
              onState: () => () => undefined,
            },
          },
        });
      });
    }
    seedLayout(
      ["A", "B", "C"].map((id) => ({
        id,
        name: id,
        root: [{ pane: `p-${id}`, terminal: startShell("host", `append-${id.toLowerCase()}`) }],
      })),
    );
    await page.goto("/");
    await expect(tabs(page)).toHaveCount(3);
    await tabs(page).nth(0).click();
    await expect(tabs(page).nth(0)).toHaveAttribute("aria-selected", "true");

    switch (entry) {
      case "plus":
        await pressNewTab(page.getByRole("button", { name: "New tab", exact: true }));
        break;
      case "Cmd+T":
        await pressShortcut(page, "tab.new");
        break;
      case "palette":
        await pressShortcut(page, "app.palette");
        await page.getByRole("combobox").fill("New tab");
        await page.getByRole("option", { name: /^New tab/ }).click();
        break;
      case "browser":
      case "devices":
        await page.getByRole("button", { name: "New tab", exact: true }).click();
        await page.getByRole("menuitem", { name: entry === "browser" ? /^Browser/ : /^Devices/ }).click();
        break;
    }

    await expect(tabs(page)).toHaveCount(4);
    expect((await domOrder(page)).slice(0, 3)).toEqual(["A", "B", "C"]);
    await expect(tabs(page).nth(3)).toHaveAttribute("aria-selected", "true");
    const selected = (await domOrder(page))[3];
    await expect
      .poll(() => {
        const doc = getCoreDoc(LAYOUT_DOC);
        return isJsonObject(doc) ? tabsOf(doc).map((tab) => tab.id) : [];
      })
      .toEqual(["A", "B", "C", selected]);
    await page.screenshot({ path: info.outputPath(`${entry}-desktop.png`) });
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.locator("main")).toBeVisible();
    await page.screenshot({ path: info.outputPath(`${entry}-phone.png`) });
  });
}
