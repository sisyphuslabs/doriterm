import { MOTION } from "@doriface/ui";
import { expect, test } from "./fixtures.ts";
import { endOwnTerminals } from "./own-terminals.ts";
import { openPhoneTerminal, PHONE } from "./phone-key-bar.ts";
import { AWAY, countDeepCopies, deepCopies, layerTaking } from "./push-layers.ts";

// Back on a touch phone pops the history at once and slides the terminal screen itself off over the list (#2787): the
// real screen, out of reach while it leaves, not a copy of it (#3090), and nothing is left behind.

test.use({ serviceWorkers: "block", ...PHONE });

endOwnTerminals();

test("Back slides the terminal screen itself off over the list, copies nothing, and leaves nothing behind", async ({
  page,
}) => {
  await countDeepCopies(page);
  await openPhoneTerminal(page);
  const copiesBefore = await deepCopies(page);
  const leaving = await layerTaking(page, "leaving");
  await page.getByRole("button", { name: "Back to agents" }).click();
  // The list is there at once, under the leaving screen.
  await expect(page.getByRole("heading", { name: "Agents" })).toBeVisible();
  expect(await leaving()).toEqual({ outOfReach: true, slide: MOTION.back.duration, shade: 0, terminals: 1 });
  await expect(page.locator(AWAY)).toHaveCount(0);
  expect(await deepCopies(page)).toBe(copiesBefore);
});

test("under reduced motion Back only pops: nothing slides", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openPhoneTerminal(page);
  await page.evaluate(() => {
    new MutationObserver(() => {
      if (document.querySelector('[data-push-layer="leaving"]') !== null) Reflect.set(window, "__left", true);
    }).observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["data-push-layer"],
    });
  });
  await page.getByRole("button", { name: "Back to agents" }).click();
  await expect(page.getByRole("heading", { name: "Agents" })).toBeVisible();
  expect(await page.evaluate(() => Reflect.get(window, "__left") === true)).toBe(false);
});
