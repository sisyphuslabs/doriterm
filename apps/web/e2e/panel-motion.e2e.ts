import { MOTION } from "@doriface/ui";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";
import { endOwnTerminals } from "./own-terminals.ts";
import { inserted, ready } from "./motion-watch.ts";
import { openPhoneTerminal, PHONE } from "./phone-key-bar.ts";
import { AWAY, layerTaking } from "./push-layers.ts";

// The redesign's second motion pass (#2875): panels and screens that came and went in one frame now move on the #2796
// tokens, and leave as an inert picture that plays its exit (the mechanism Back uses). The keys panel's ride is in
// phone-keys-ride.e2e.ts.

test.use({ serviceWorkers: "block" });

test.describe("an iPad in portrait (medium)", () => {
  test.use({ viewport: { width: 820, height: 1180 } });

  test("the sidebar drawer slides in with its scrim fading, and slides out as a picture", async ({ page }) => {
    await page.goto("/");
    await ready(page);
    const opening = await inserted(page, "[data-sidebar-drawer]");
    await page.getByRole("button", { name: "Show sidebar" }).click();
    expect((await opening()).motions).toContainEqual({ what: "transform", duration: MOTION.push.duration });
    await expect(page.locator("[data-sidebar-drawer]")).toBeVisible();

    const closing = await inserted(page, "[data-leaving]:has(*)");
    await page.keyboard.press("Escape");
    const picture = await closing();
    expect(picture.motions).toEqual([{ what: "transform", duration: MOTION.sheetOut.duration }]);
    expect(picture.opacity).toBe("1");
    await expect(page.locator("[data-sidebar-drawer]")).toHaveCount(0);
    await expect(page.locator("[data-leaving]")).toHaveCount(0);
  });

  test("under reduced motion the drawer cross-fades in and goes at once", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");
    await ready(page);
    const opening = await inserted(page, "[data-sidebar-drawer]");
    await page.getByRole("button", { name: "Show sidebar" }).click();
    expect((await opening()).motions.map((motion) => motion.what)).toEqual(["opacity"]);
    await expect(page.locator("[data-sidebar-drawer]")).toBeVisible();

    await page.evaluate(() => {
      new MutationObserver((records) => {
        for (const record of records)
          for (const node of record.addedNodes)
            if (node instanceof HTMLElement && node.hasAttribute("data-leaving")) Reflect.set(window, "__left", true);
      }).observe(document.body, { childList: true });
    });
    await page.keyboard.press("Escape");
    await expect(page.locator("[data-sidebar-drawer]")).toHaveCount(0);
    expect(await page.evaluate(() => Reflect.get(window, "__left") === true)).toBe(false);
  });
});

test.describe("a desktop", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("Settings' dialog scale-fades in and fades out as a picture", async ({ page }) => {
    await page.goto("/");
    await ready(page);
    const opening = await inserted(page, "[data-settings-dialog]");
    await page.getByRole("link", { name: "Settings" }).click();
    const dialog = await opening();
    expect(dialog.motions).toContainEqual({ what: "transform", duration: 220 });
    expect(dialog.motions).toContainEqual({ what: "opacity", duration: 220 });

    const closing = await inserted(page, "[data-leaving]:has(*)");
    await page.keyboard.press("Escape");
    expect((await closing()).motions).toEqual([{ what: "opacity,transform", duration: MOTION.sheetOut.duration }]);
    await expect(page.locator("[data-leaving]")).toHaveCount(0);
  });

  test("Settings scrolled partway leaves showing what was on screen, not its top", async ({ page }) => {
    await page.goto("/");
    await ready(page);
    await page.getByRole("link", { name: "Settings" }).click();
    await page.getByRole("navigation", { name: "Settings" }).getByRole("button", { name: "Keybindings" }).click();
    const body = page.locator('[data-settings-dialog] [data-slot="settings-body"]');
    const top = await body.evaluate((viewport) => {
      viewport.scrollTop = 400;
      return viewport.scrollTop;
    });
    expect(top).toBeGreaterThan(0);

    const closing = await inserted(page, "[data-leaving]:has(*)");
    await page.keyboard.press("Escape");
    expect((await closing()).scrolled).toBe(top);
  });
});

test.describe("a touch phone", () => {
  test.use(PHONE);

  endOwnTerminals();

  test("Settings is pushed in from the trailing edge and slides off as Back does", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Agents" })).toBeVisible({ timeout: 20_000 });
    await ready(page);
    const opening = await inserted(page, "[data-settings-sheet]");
    // Read in the first frame they play in: a busy computer can answer a later question only once they have ended.
    const moving = await page.evaluateHandle(() => ({
      under: new Promise<{ slide: number[]; shade: number[] }>((resolve) => {
        const look = (): void => {
          const screen = document.querySelector("[data-workspace] > *");
          const [slide = [], shade = []] = [screen, screen?.querySelector(":scope > div[inert]")].map((element) =>
            (element?.getAnimations() ?? []).map((motion) => Number(motion.effect?.getComputedTiming().duration ?? 0)),
          );
          if (slide.length === 0) requestAnimationFrame(look);
          else resolve({ slide, shade });
        };
        look();
      }),
    }));
    await page.getByRole("link", { name: "Settings" }).click();
    // Opaque: a push that also faded would show the list through the screen mid-slide.
    expect((await opening()).motions).toEqual([{ what: "transform", duration: MOTION.push.duration }]);
    // The list itself, not a copy, moves off under the sheet for the push and dims by a shade's opacity, which the
    // compositor plays (#3090); then the workspace is hidden (#879).
    expect(await moving.evaluate((armed) => armed.under)).toEqual({
      slide: [MOTION.push.duration],
      shade: [MOTION.push.duration],
    });
    await expect(page.locator("[data-workspace] h1")).toBeHidden();
    await expect(page.locator("[data-leaving]")).toHaveCount(0);

    const closing = await inserted(page, "[data-leaving]");
    await page.keyboard.press("Escape");
    const picture = await closing();
    expect(picture.motions).toEqual([{ what: "transform", duration: MOTION.back.duration }]);
    expect(picture.opacity).toBe("1");
    await expect(page.getByRole("heading", { name: "Agents" })).toBeVisible();
    await expect(page.locator("[data-leaving]")).toHaveCount(0);
  });

  test("Back slides the terminal screen off as it was drawn, opaque, not from its own arrival", async ({ page }) => {
    await openPhoneTerminal(page);
    const leaving = await layerTaking(page, "leaving");
    await page.getByRole("button", { name: "Back to agents" }).click();
    expect(await leaving()).toEqual({ outOfReach: true, slide: MOTION.back.duration, shade: 0, terminals: 1 });
    expect(
      await page
        .locator('[data-push-layer="leaving"] .motion-push')
        .evaluate((screen) => getComputedStyle(screen).opacity),
    ).toBe("1");
  });

  test("New tab pushes the terminal screen in opaque, as the Back that leaves it slides it off", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Agents" })).toBeVisible({ timeout: 20_000 });
    await ready(page);
    const opening = await inserted(page, ".motion-push");
    const covered = await layerTaking(page, "under");
    await page.getByRole("banner").getByRole("button", { name: "New tab" }).click();
    expect((await opening()).motions).toEqual([{ what: "transform", duration: MOTION.push.duration }]);
    // The list itself stays under the arriving screen for the push, so it never slides over an empty page; it dims by
    // a shade's opacity, which the compositor plays, not by a filter repainted every frame.
    expect(await covered()).toEqual({
      outOfReach: true,
      slide: MOTION.push.duration,
      shade: MOTION.push.duration,
      terminals: 0,
    });
    await expect(page.locator(AWAY)).toHaveCount(0);
  });

  test.describe("under reduced motion", () => {
    test.use({ reducedMotion: "reduce" });

    test("the terminal's push cross-fades in place", async ({ page }) => {
      await page.goto("/");
      await expect(page.getByRole("heading", { name: "Agents" })).toBeVisible({ timeout: 20_000 });
      await ready(page);
      const opening = await inserted(page, ".motion-push");
      await page.getByRole("banner").getByRole("button", { name: "New tab" }).click();
      const seen = await opening();
      expect(seen.motions.map((motion) => motion.what)).toEqual(["opacity"]);
      expect(seen.opacity).toBe("0");
    });

    test("a sheet cross-fades in place instead of appearing in one frame", async ({ page }) => {
      await openPhoneTerminal(page);
      const runs = await dialogTransitions(page);
      await page
        .getByRole("banner")
        .getByRole("button", { name: /^Session actions for / })
        .click();
      expect(await runs()).toContain("opacity");
    });
  });
});

/** The properties of the first transitions a dialog runs from now on, collected as the browser starts them. */
async function dialogTransitions(page: Page): Promise<() => Promise<readonly string[]>> {
  const watch = await page.evaluateHandle(() => ({
    seen: new Promise<string[]>((resolve) => {
      const names: string[] = [];
      document.addEventListener("transitionrun", (event) => {
        if (!(event.target instanceof HTMLElement) || event.target.getAttribute("role") !== "dialog") return;
        names.push(event.propertyName);
        queueMicrotask(() => resolve(names));
      });
    }),
  }));
  return () => watch.evaluate((armed) => armed.seen);
}
