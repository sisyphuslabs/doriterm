import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { endAgent, startAgent } from "./agents.ts";
import { expect, test } from "./fixtures.ts";
import { seedSpaces } from "./layout-doc.ts";
import { PHONE } from "./phone-key-bar.ts";
import { AWAY } from "./push-layers.ts";

// Back from a space once slid a still copy of it off over the list, and that copy, taken for a pushed screen, laid the
// space's tabs under the list for the length of a push: they flashed over the list after Back and under the next space
// pushed in (#3108). The screens are real now (#3090). Every frame of Spaces -> space, space -> Spaces and a quick
// second push is read: a screen covered by a push is never one holding tabs, a pushed screen always paints over the one
// it covers, and no frame after the next tap shows the first space's tabs outside the screen sliding away.

test.use({ serviceWorkers: "block", ...PHONE });

declare global {
  interface Window {
    overlap: string[];
    tappedInfra: boolean;
  }
}

test("Spaces and a space's tabs never overlap while one is pushed over or taken off the other", async ({ page }) => {
  const root = mkdtempSync(join(tmpdir(), "back-ghost-"));
  const tabs = {
    deploy: startAgent("host", "deploy", "blocked", "website"),
    tests: startAgent("host", "tests", "done", "website"),
    plan: startAgent("host", "plan", "working", "infra"),
  };
  try {
    seedSpaces([
      {
        id: "spc-web",
        name: "website",
        folder: mkdtempSync(join(root, "website-")),
        tabs: [
          { id: "tb-deploy", name: "", terminal: tabs.deploy },
          { id: "tb-tests", name: "", terminal: tabs.tests },
        ],
      },
      {
        id: "spc-infra",
        name: "infra",
        folder: mkdtempSync(join(root, "infra-")),
        tabs: [{ id: "tb-plan", name: "", terminal: tabs.plan }],
      },
    ]);
    await page.goto("/?v=spaces");
    const websiteRow = page.getByRole("button", { name: /^website\b/ }).first();
    await expect(websiteRow).toBeVisible({ timeout: 20_000 });
    await expect.poll(() => page.evaluate(() => document.documentElement.hasAttribute("data-ready"))).toBe(true);
    await page.evaluate(() => {
      window.overlap = [];
      window.tappedInfra = false;
      const sample = (): void => {
        const screen = document.querySelector('[data-push-layer="current"] .motion-push');
        for (const under of document.querySelectorAll<HTMLElement>('[data-push-layer="under"]')) {
          const maps = [...under.querySelectorAll("[data-tab-map]")].map(
            (map) => map.querySelector(":scope > button > span.truncate")?.textContent ?? "",
          );
          if (maps.length > 0) window.overlap.push(`tabs under the page: ${maps.join(",")}`);
          const before =
            screen !== null && (under.compareDocumentPosition(screen) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
          if (screen !== null && !before) window.overlap.push("pushed screen under the list");
        }
        if (window.tappedInfra) {
          const left = [...document.querySelectorAll<HTMLElement>("[data-tab-map]")]
            .filter((map) => map.closest('[data-push-layer="leaving"]') === null)
            .map((map) => map.querySelector(":scope > button > span.truncate")?.textContent ?? "")
            .filter((name) => name === "deploy" || name === "tests");
          if (left.length > 0) window.overlap.push(`website tabs after infra tap: ${left.join(",")}`);
        }
        requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
    });
    await websiteRow.tap();
    await expect(page.getByRole("region", { name: "Tabs" })).toBeVisible();
    await expect(page.locator(AWAY)).toHaveCount(0);
    await page.getByRole("button", { name: /^Back to/ }).tap();
    const infraRow = page.getByRole("button", { name: /^infra\b/ }).first();
    await expect(infraRow).toBeVisible();
    // Tapped while Back still plays, as a quick reader does.
    await page.evaluate(() => {
      window.tappedInfra = true;
    });
    await infraRow.tap();
    await expect(page.getByRole("heading", { name: "infra" })).toBeVisible();
    await expect(page.locator(AWAY)).toHaveCount(0);
    expect(await page.evaluate(() => window.overlap)).toEqual([]);
  } finally {
    for (const terminal of Object.values(tabs)) endAgent("host", terminal);
  }
});
