import type { Page } from "@playwright/test";
import { swipe } from "./touch-swipe.ts";
import { atRest } from "./at-rest.ts";
import { expect, test } from "./fixtures.ts";
import { endOwnTerminals } from "./own-terminals.ts";
import { openPhoneTerminal, PHONE } from "./phone-key-bar.ts";
import { AWAY, countDeepCopies, deepCopies, leftward } from "./push-layers.ts";

// Back by swiping from a pushed phone screen's leading edge (#3032): the screen follows the finger, a release past half
// way or a flick goes back, anything else springs back. The screen under the finger and the one it uncovers are both
// the real screens (#3090): nothing is copied for a swipe.

test.use({ serviceWorkers: "block", ...PHONE });

endOwnTerminals();

const agents = (page: Page) => page.getByRole("heading", { name: "Agents" });

test("a slow swipe from the edge past half the screen goes back, the screen leaving from where the finger let go", async ({
  page,
}) => {
  await countDeepCopies(page);
  const terminal = await openPhoneTerminal(page);
  const copiesBefore = await deepCopies(page);
  const slid = await page.evaluateHandle(() => ({
    motions: new Promise<string[]>((resolve) => {
      new MutationObserver((_records, observer) => {
        const layer = document.querySelector('[data-push-layer="leaving"]');
        if (layer === null) return;
        observer.disconnect();
        const screen = layer.querySelector(".motion-push");
        resolve(
          (screen?.getAnimations() ?? []).map((motion) =>
            Object.keys((motion.effect as KeyframeEffect).getKeyframes()[0] ?? {})
              .filter((key) => !["offset", "easing", "composite", "computedOffset"].includes(key))
              .join(","),
          ),
        );
      }).observe(document.body, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ["data-push-layer"],
      });
    }),
  }));
  await swipe(page, 4, 260, 900);
  expect(await slid.evaluate((watch) => watch.motions)).toEqual(["transform"]);
  await expect(agents(page)).toBeVisible();
  await expect(terminal).toHaveCount(0);
  await expect(page.locator(AWAY)).toHaveCount(0);
  expect(await deepCopies(page)).toBe(copiesBefore);
});

test("a short slow swipe springs back and leaves the terminal where it was", async ({ page }) => {
  const terminal = await openPhoneTerminal(page);
  await swipe(page, 4, 120, 900);
  await atRest(page);
  await expect(terminal).toBeVisible();
  await expect(agents(page)).toHaveCount(0);
  const transform = await page.locator(".motion-push").evaluate((screen) => getComputedStyle(screen).transform);
  expect(transform).toBe("none");
  await expect(page.locator(AWAY)).toHaveCount(0);
});

test("a short flick goes back at the finger's speed", async ({ page }) => {
  await openPhoneTerminal(page);
  await swipe(page, 4, 90, 60, 6);
  await expect(agents(page)).toBeVisible();
});

test("a swipe that does not start at the edge is the terminal's, not Back", async ({ page }) => {
  const terminal = await openPhoneTerminal(page);
  await swipe(page, 120, 380, 300);
  await atRest(page);
  await expect(terminal).toBeVisible();
  await expect(agents(page)).toHaveCount(0);
});

// The sheet once vanished where the finger let go, over an empty page: the workspace under it stayed hidden for the swipe.
test("Settings on a phone goes back by the same swipe, sliding off over the workspace from where the finger let go", async ({
  page,
}) => {
  await page.goto("/");
  await expect(agents(page)).toBeVisible({ timeout: 20_000 });
  await page.getByRole("link", { name: "Settings" }).first().click();
  await expect(page.locator("[data-settings-sheet]")).toBeVisible();
  await atRest(page);
  await page.evaluate(() => {
    const frames = { lefts: [] as number[], hidden: 0 };
    Reflect.set(window, "settingsFrames", frames);
    const sample = (): void => {
      // The sheet, then the picture of it that plays the rest of its slide once Settings is left.
      const sheet = document.querySelector("[data-settings-sheet]") ?? document.querySelector("body > [data-leaving]");
      if (sheet !== null) {
        const left = sheet.getBoundingClientRect().left;
        frames.lefts.push(left);
        const screen = document.querySelector('[data-workspace] [data-push-layer="current"]');
        if (left > 0 && (screen === null || getComputedStyle(screen).visibility !== "visible")) frames.hidden++;
      }
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
  await swipe(page, 4, 300, 600);
  await expect(page.locator("[data-settings-sheet]")).toHaveCount(0);
  await expect(agents(page)).toBeVisible();
  await atRest(page);
  const frames = await page.evaluate(
    () => Reflect.get(window, "settingsFrames") as { lefts: number[]; hidden: number },
  );
  expect(leftward(frames.lefts)).toEqual([]);
  expect(frames.lefts.at(-1)).toBeGreaterThanOrEqual(389);
  expect(frames.hidden).toBe(0);
});

test.describe("under reduced motion", () => {
  test.use({ reducedMotion: "reduce" });

  test("the swipe still goes back, without the screen sliding off", async ({ page }) => {
    await openPhoneTerminal(page);
    await page.evaluate(() => {
      new MutationObserver(() => {
        const layer = document.querySelector('[data-push-layer="leaving"]');
        if (layer !== null && layer.getAnimations({ subtree: true }).some((motion) => motion.effect !== null))
          Reflect.set(window, "__slid", true);
      }).observe(document.body, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ["data-push-layer"],
      });
    });
    await swipe(page, 4, 260, 900);
    await expect(agents(page)).toBeVisible();
    expect(await page.evaluate(() => Reflect.get(window, "__slid") === true)).toBe(false);
  });
});
