import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { endAgent, startAgent } from "./agents.ts";
import { expect, test } from "./fixtures.ts";
import { seedSpaces } from "./layout-doc.ts";
import { PHONE } from "./phone-key-bar.ts";

// Back from a space slides a still copy of it off over the list. That copy kept the space screen's classes, so the
// screen it copied took it for a screen pushed over it and laid its own tabs under the list for the length of a push:
// the tabs flashed over the list after Back and under the next space pushed in (#3108). Every frame of Spaces -> space,
// space -> Spaces and a quick second push is read: only the screen that goes may be pictured under the page, a pushed
// screen always paints over that picture, and no frame after the next tap shows the first space's tabs.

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
        const screen = document.querySelector(".motion-push:not([data-leaving])");
        for (const picture of document.querySelectorAll<HTMLElement>("[data-leaving]")) {
          const under = picture.style.zIndex === "0";
          const maps = [...picture.querySelectorAll("[data-tab-map]")].map(
            (map) => map.querySelector(":scope > button > span.truncate")?.textContent ?? "",
          );
          if (under && maps.length > 0) window.overlap.push(`tabs under the page: ${maps.join(",")}`);
          const before =
            screen !== null && (picture.compareDocumentPosition(screen) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
          if (under && screen !== null && !before) window.overlap.push("pushed screen under the list's picture");
        }
        if (window.tappedInfra) {
          const left = [...document.querySelectorAll<HTMLElement>("[data-tab-map]")]
            .filter((map) => map.closest<HTMLElement>("[data-leaving]")?.style.zIndex !== "40")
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
    await expect(page.locator("[data-leaving]")).toHaveCount(0);
    await page.getByRole("button", { name: /^Back to/ }).tap();
    const infraRow = page.getByRole("button", { name: /^infra\b/ }).first();
    await expect(infraRow).toBeVisible();
    // Tapped while Back still plays, as a quick reader does.
    await page.evaluate(() => {
      window.tappedInfra = true;
    });
    await infraRow.tap();
    await expect(page.getByRole("heading", { name: "infra" })).toBeVisible();
    await expect(page.locator("[data-leaving]")).toHaveCount(0);
    expect(await page.evaluate(() => window.overlap)).toEqual([]);
  } finally {
    for (const terminal of Object.values(tabs)) endAgent("host", terminal);
  }
});
