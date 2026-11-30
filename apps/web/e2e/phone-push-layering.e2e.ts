import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { endAgent, startAgent } from "./agents.ts";
import { expect, test } from "./fixtures.ts";
import { seedSpaces } from "./layout-doc.ts";
import { PHONE } from "./phone-key-bar.ts";

// A space pushed over the Spaces list always draws over the list's picture beneath it: also when its slide never runs
// (WebKit may drop an @starting-style transition) or has settled before the picture goes. Before, its positioned rows
// and buttons painted over that picture while its text and background painted under it, both lists at once.

test.use({ serviceWorkers: "block", ...PHONE });

test("a pushed space stays over the list beneath it on every frame, slide or no slide", async ({ page }) => {
  const root = mkdtempSync(join(tmpdir(), "push-layering-"));
  const tabs = [startAgent("host", "deploy", "blocked", "website"), startAgent("host", "tests", "done", "website")];
  try {
    seedSpaces([
      {
        id: "spc-web",
        name: "website",
        folder: mkdtempSync(join(root, "website-")),
        tabs: tabs.map((terminal, index) => ({ id: `tb-${index}`, name: "", terminal })),
      },
    ]);
    await page.goto("/?v=spaces");
    const row = page.getByRole("button", { name: /^website\b/ }).first();
    await expect(row).toBeVisible({ timeout: 20_000 });
    await expect.poll(() => page.evaluate(() => document.documentElement.hasAttribute("data-ready"))).toBe(true);
    // No slide: the arriving screen is at rest from its first frame while the list's picture lies under it.
    await page.addStyleTag({ content: ".motion-arrive { transition: none !important; }" });
    await page.evaluate(() => {
      const frames: string[] = [];
      Reflect.set(window, "layering", frames);
      const sample = (): void => {
        const under = document.querySelector<HTMLElement>("[data-leaving]");
        const screen = document.querySelector<HTMLElement>(".motion-push");
        if (under !== null && screen !== null) {
          const style = getComputedStyle(screen);
          // One layer at the picture's level or above, painted after it: the picture is first in the body.
          const layer = style.position !== "static" && style.zIndex !== "auto";
          const after = (under.compareDocumentPosition(screen) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
          const over = layer && Number(style.zIndex) >= Number(under.style.zIndex) && after;
          frames.push(over ? "over" : `z ${style.zIndex}`);
        }
        if (frames.length === 0 || under !== null) requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
    });
    await row.click();
    await expect(page.getByRole("region", { name: "Tabs" })).toBeVisible();
    await expect(page.locator("[data-leaving]")).toHaveCount(0);
    const frames = await page.evaluate(() => Reflect.get(window, "layering") as string[]);
    expect(frames.length).toBeGreaterThan(0);
    expect(frames.filter((frame) => frame !== "over")).toEqual([]);
  } finally {
    for (const terminal of tabs) endAgent("host", terminal);
  }
});
