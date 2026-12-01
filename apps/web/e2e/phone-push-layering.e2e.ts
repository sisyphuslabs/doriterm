import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { endAgent, startAgent } from "./agents.ts";
import { expect, test } from "./fixtures.ts";
import { seedSpaces } from "./layout-doc.ts";
import { PHONE } from "./phone-key-bar.ts";
import { AWAY, countDeepCopies, deepCopies } from "./push-layers.ts";

// A space pushed over the Spaces list always draws over the real list beneath it: also when its slide never runs (WebKit
// may drop an @starting-style transition) or has settled before the list goes. Before, its positioned rows and buttons
// painted over the list under it while its text and background painted under it, both lists at once. The list under it
// is the list itself, never a copy of it (#3090).

test.use({ serviceWorkers: "block", ...PHONE });

test("a pushed space stays over the real list beneath it on every frame, slide or no slide", async ({ page }) => {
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
    await countDeepCopies(page);
    await page.goto("/?v=spaces");
    const row = page.getByRole("button", { name: /^website\b/ }).first();
    await expect(row).toBeVisible({ timeout: 20_000 });
    await expect.poll(() => page.evaluate(() => document.documentElement.hasAttribute("data-ready"))).toBe(true);
    // No slide: the arriving screen is at rest from its first frame while the list lies under it.
    await page.addStyleTag({ content: ".motion-arrive { transition: none !important; }" });
    const copiesBefore = await deepCopies(page);
    await page.evaluate(() => {
      const frames: string[] = [];
      Reflect.set(window, "layering", frames);
      const sample = (): void => {
        const under = document.querySelector<HTMLElement>('[data-push-layer="under"]');
        const screen = document.querySelector<HTMLElement>('[data-push-layer="current"] .motion-push');
        if (under !== null && screen !== null) {
          const style = getComputedStyle(screen);
          // One layer of its own, painted after the list's layer: the list's comes first in the page.
          const layer = style.position !== "static" && style.zIndex !== "auto";
          const after = (under.compareDocumentPosition(screen) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
          const real = under.querySelector('[data-slot="agents-list"]') !== null;
          frames.push(layer && after && real ? "over" : `z ${style.zIndex} after ${after} real ${real}`);
        }
        if (frames.length === 0 || under !== null) requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
    });
    await row.click();
    await expect(page.getByRole("region", { name: "Tabs" })).toBeVisible();
    await expect(page.locator(AWAY)).toHaveCount(0);
    const frames = await page.evaluate(() => Reflect.get(window, "layering") as string[]);
    expect(frames.length).toBeGreaterThan(0);
    expect(frames.filter((frame) => frame !== "over")).toEqual([]);
    expect(await deepCopies(page)).toBe(copiesBefore);
  } finally {
    for (const terminal of tabs) endAgent("host", terminal);
  }
});
