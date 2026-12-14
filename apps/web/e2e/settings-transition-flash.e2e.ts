import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { atRest } from "./at-rest.ts";
import { setCoreDoc } from "./core-doc.ts";
import { expect, test } from "./fixtures.ts";
import { watchFlashes } from "./flash-frames.ts";
import { LAYOUT_DOC } from "./layout-doc.ts";
import { endOwnTerminals } from "./own-terminals.ts";
import { PHONE } from "./phone-key-bar.ts";
import { pressShortcut } from "./platform-keys.ts";
import { swipe } from "./touch-swipe.ts";

test.use({ ...PHONE, serviceWorkers: "block" });
endOwnTerminals();

const places = [
  "Agents",
  "Spaces",
  "Devices",
  "Terminals",
  "Files",
  "File",
  "Changes",
  "Devices from a space",
  "Panel",
  "Terminal",
] as const;
type Place = (typeof places)[number];

async function show(page: Page, place: Place, folder: string) {
  writeFileSync(join(folder, "notes.txt"), "a note");
  setCoreDoc(LAYOUT_DOC, {
    spaces: [
      {
        id: "spc-source",
        name: "Sample",
        folder,
        tabs: [
          {
            id: "tb-source",
            name: "Panel",
            root: {
              type: "row",
              id: "tb-source",
              children: [{ type: "block", id: "p-source", content: { mod: "doriterm.devices" } }],
            },
          },
        ],
      },
    ],
  });
  if (place === "Agents" || place === "Spaces" || place === "Devices" || place === "Terminal") {
    await page.goto("/");
    await expect(page.locator("html[data-ready]")).toHaveCount(1, { timeout: 20_000 });
    if (place === "Terminal") {
      await page.getByRole("banner").getByRole("button", { name: "New tab" }).click();
      await expect(page.locator("[data-terminal]")).toBeVisible();
    } else if (place !== "Agents") {
      await page.getByRole("navigation", { name: "Sections" }).getByRole("button", { name: place }).click();
    }
  } else {
    await page.goto("/?v=spaces&s=space%3Aspc-source");
    await expect(page.locator("[data-tab-map]")).toBeVisible({ timeout: 20_000 });
    if (place === "Panel") {
      await page.locator("[data-tab-map]").getByRole("button", { name: /Panel/ }).first().click();
      await expect(page.locator("[data-phone-pane]")).toBeVisible();
    } else if (place === "Devices from a space") {
      await page
        .getByRole("navigation", { name: "Sections" })
        .getByRole("button", { name: "Devices", exact: true })
        .click();
    } else if (place !== "Terminals") {
      const name = place === "File" ? "Files" : place;
      await page.getByRole("group", { name: "Sample views" }).getByRole("button", { name, exact: true }).click();
      if (place === "File") {
        await page.getByRole("button", { name: "notes.txt" }).click();
        await expect(page.locator('[data-slot="viewer-text"]')).toContainText("a note");
      }
    }
  }
  await atRest(page);
  const layer = page.locator('[data-push-layer="current"]');
  const tab = layer.locator('[data-slot="tab-panel"]:not([aria-hidden])');
  if (place === "File" || place === "Terminal" || place === "Panel") return layer;
  await expect(tab).toHaveAttribute("data-tab", place === "Devices from a space" ? "devices" : place.toLowerCase());
  return tab;
}

// Hit testing alone cannot tell two peer tabs in one stack layer apart. Watch the original panel too, including
// commits while the workspace is inert. The hit-test probe temporarily lifts inert, so observe aria-hidden instead.
for (const place of places) {
  test(`Settings from ${place} keeps its source through push, Back, resize and swipe`, async ({ page }) => {
    const folder = mkdtempSync(join(tmpdir(), "source-"));
    try {
      const source = await show(page, place, folder);
      const url = page.url();
      const check = await source.evaluateHandle((node) => {
        let lost = false;
        const sample = () => {
          lost ||=
            !node.isConnected ||
            node.getAttribute("aria-hidden") === "true" ||
            node.closest("[data-push-layer]")?.getAttribute("data-push-layer") !== "current";
        };
        const observer = new MutationObserver(sample);
        observer.observe(document.body, {
          subtree: true,
          childList: true,
          attributes: true,
          attributeFilter: ["aria-hidden", "data-push-layer"],
        });
        return () => {
          sample();
          observer.disconnect();
          return lost;
        };
      });
      const sheet = page.locator("[data-settings-sheet]");
      const open = async () => {
        const gear = page.getByRole("link", { name: /^Settings/ });
        if (place === "Spaces" || place === "Agents") await gear.click();
        else await pressShortcut(page, "app.settings");
        await expect(sheet).toBeVisible();
        await atRest(page);
      };
      const clean = async (step: () => Promise<void>) => {
        const flashes = await watchFlashes(page);
        await step();
        await atRest(page);
        expect(await flashes()).toEqual([]);
      };
      await clean(open);
      await clean(() => page.getByRole("button", { name: "Done, close settings" }).click());
      await expect(page).toHaveURL(url);
      await open();
      await clean(async () => {
        await page.setViewportSize({ width: 900, height: 844 });
        await expect(page.locator("[data-settings-dialog]")).toBeVisible();
      });
      await clean(async () => {
        await page.setViewportSize(PHONE.viewport);
        await expect(sheet).toBeVisible();
      });
      await clean(() => swipe(page, 4, 300, 600));
      await expect(page).toHaveURL(url);
      await expect(source).toBeVisible();
      expect(await check.evaluate((lost) => lost())).toBe(false);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
}
