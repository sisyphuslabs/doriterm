import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { endAgent, startAgent } from "./agents.ts";
import { expect, test } from "./fixtures.ts";
import { seedSpaces } from "./layout-doc.ts";
import { PHONE } from "./phone-key-bar.ts";

// Back from a space slides a still copy of it off over the list. That copy kept the space screen's classes, so the
// screen it copied, unmounting, took it for a screen pushed over it and laid its own tabs under the list for the length
// of a push: once Back's copies were gone, the space's tabs flashed over the list, and over the next space pushed in
// right after. Every frame of Back and of the next push is read here: no picture of a space's tabs is laid under the
// page, and once the next space is tapped no frame shows the first space's tabs.

test.use({ serviceWorkers: "block", ...PHONE });

test("Back from a space leaves no picture of its tabs under the list or the next space", async ({ page }) => {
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
    const website = page.getByRole("button", { name: /^website\b/ }).first();
    await expect(website).toBeVisible({ timeout: 20_000 });
    await expect.poll(() => page.evaluate(() => document.documentElement.hasAttribute("data-ready"))).toBe(true);
    await website.tap();
    await expect(page.getByRole("region", { name: "Tabs" })).toBeVisible();
    await expect(page.locator("[data-leaving]")).toHaveCount(0);

    await page.evaluate(() => {
      const seen: string[] = [];
      Reflect.set(window, "ghostTabs", seen);
      Reflect.set(window, "tappedInfra", false);
      const names = (scope: Element): string[] =>
        [...scope.querySelectorAll("[data-tab-map] > button > span.truncate")].map((name) => name.textContent ?? "");
      // Back's own copy slides off over the page (z-index 40) as it should; any other tab map is on screen.
      const slidingOff = (map: Element): boolean =>
        map.closest<HTMLElement>("[data-leaving]")?.style.zIndex === "40";
      const sample = (): void => {
        for (const picture of document.querySelectorAll<HTMLElement>("[data-leaving]")) {
          const under = names(picture);
          if (picture.style.zIndex === "0" && under.length > 0) seen.push(`under: ${under.join(",")}`);
        }
        if (Reflect.get(window, "tappedInfra") === true) {
          const website = [...document.querySelectorAll("[data-tab-map]")]
            .filter((map) => !slidingOff(map))
            .map((map) => map.querySelector(":scope > button > span.truncate")?.textContent ?? "")
            .filter((name) => name === "deploy" || name === "tests");
          if (website.length > 0) seen.push(`after infra tap: ${website.join(",")}`);
        }
        requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
    });
    await page.getByRole("button", { name: /^Back to/ }).tap();
    const infra = page.getByRole("button", { name: /^infra\b/ }).first();
    await expect(infra).toBeVisible();
    // The next space is tapped while Back still plays, as a quick reader does.
    await page.evaluate(() => Reflect.set(window, "tappedInfra", true));
    await infra.tap();
    await expect(page.getByRole("heading", { name: "infra" })).toBeVisible();
    await expect(page.locator("[data-leaving]")).toHaveCount(0);
    expect(await page.evaluate(() => Reflect.get(window, "ghostTabs") as string[])).toEqual([]);
  } finally {
    for (const terminal of Object.values(tabs)) endAgent("host", terminal);
  }
});
