import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { endAgent, startAgent } from "./agents.ts";
import { expect, test } from "./fixtures.ts";
import { seedSpaces } from "./layout-doc.ts";
import { PHONE } from "./phone-key-bar.ts";
import { AWAY, countDeepCopies, deepCopies, leftward } from "./push-layers.ts";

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

// Back tapped while the push still slides the space in: the space went on arriving under its own slide off, drawn back
// to the left before it left, and the list was mounted again a third of the way off, wherever the push had it.
test("Back during a push takes both screens on from where the push has them, never back the way they came", async ({
  page,
}) => {
  const root = mkdtempSync(join(tmpdir(), "push-back-"));
  const tabs = [startAgent("host", "deploy", "blocked", "website")];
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
    await page.evaluate(() => {
      // Every frame from the push's first: where each screen is drawn, and whether Back has taken over yet.
      const frames: { list: number; space: number; back: boolean }[] = [];
      Reflect.set(window, "backFrames", frames);
      let tapped = false;
      // The list in view before the push: Back returns to this very element, not a new mount of it.
      Reflect.set(window, "listBeforePush", document.querySelector('[data-slot="agents-list"]'));
      const sample = (): void => {
        const list = document.querySelector('[data-push-layer]:has([data-slot="agents-list"])');
        const space = document.querySelector('[data-push-layer]:not(:has([data-slot="agents-list"])) .motion-push');
        if (space !== null || frames.length > 0) {
          frames.push({
            list: list?.getBoundingClientRect().left ?? Number.NaN,
            space: space?.getBoundingClientRect().left ?? Number.NaN,
            back: document.querySelector('[data-push-layer="leaving"]') !== null || frames.at(-1)?.back === true,
          });
        }
        // Tapped half way in, as a person who opened the wrong space does.
        if (!tapped && space !== null && space.getBoundingClientRect().left < innerWidth / 2) {
          tapped = true;
          space.querySelector<HTMLElement>('button[aria-label^="Back to"]')?.click();
        }
        requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
    });
    await row.click();
    await expect(page.getByRole("region", { name: "Tabs" })).toHaveCount(0);
    await expect(page.locator(AWAY)).toHaveCount(0);
    const frames = await page.evaluate(
      () => Reflect.get(window, "backFrames") as { list: number; space: number; back: boolean }[],
    );
    const start = frames.findIndex((frame) => frame.back);
    expect(start).toBeGreaterThanOrEqual(2);
    for (const screen of ["list", "space"] as const) {
      const lefts = frames.map((frame) => frame[screen]);
      const [twoBefore, before, first] = [lefts[start - 2] ?? 0, lefts[start - 1] ?? 0, lefts[start] ?? 0];
      // Back starts from where the push has the screen as it takes over: at most the push's own next step on from the
      // last frame drawn (the tap may commit a frame later), never a jump of its own.
      expect(before - first, `${screen} as Back takes over`).toBeLessThanOrEqual(2 * Math.abs(before - twoBefore) + 1);
      expect(leftward(lefts.slice(start)), `${screen} under Back`).toEqual([]);
    }
    expect(frames.at(-1)?.list).toBe(0);
    expect(
      await page.evaluate(
        () => Reflect.get(window, "listBeforePush") === document.querySelector('[data-slot="agents-list"]'),
      ),
      "Back returns to the list the push covered, not a new mount of it",
    ).toBe(true);
  } finally {
    for (const terminal of tabs) endAgent("host", terminal);
  }
});
