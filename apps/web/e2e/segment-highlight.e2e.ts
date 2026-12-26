import { atRest } from "./at-rest.ts";
import { expect, test } from "./fixtures.ts";
import { openSettingsSection } from "./settings-sections.ts";

test.use({ serviceWorkers: "block" });

test("typing choices slide from the drawn position without resizing the buttons", async ({ page }) => {
  await page.goto("/settings");
  await openSettingsSection(page, "This device");
  const group = page.getByRole("group", { name: "Show typing before the host echoes it" });
  await expect(group).toBeVisible();
  await atRest(page);
  const choices = group.getByRole("button");
  const widths = () => choices.evaluateAll((buttons) => buttons.map((b) => b.getBoundingClientRect().width));
  const initial = await widths();
  expect(new Set(initial).size).toBeGreaterThan(1);
  const positions = await group.evaluate(async (root) => {
    const [first, second, third] = root.querySelectorAll("button");
    if (!first || !second || !third) throw new Error("Missing typing choice");
    const drawn = () => {
      const mark = root.querySelector("[aria-pressed=true] [data-slot=segment-highlight]");
      if (!mark || getComputedStyle(mark).visibility !== "visible") throw new Error("Missing highlight");
      return mark;
    };
    const origin = first.getBoundingClientRect().x;
    second.click();
    await Promise.resolve();
    const move = drawn().getAnimations()[0];
    if (!move) throw new Error("Selection did not slide");
    move.pause();
    move.currentTime = Number(move.effect?.getTiming().duration) / 4;
    const mid = drawn().getBoundingClientRect().x;
    third.click();
    await Promise.resolve();
    return { origin, mid, next: drawn().getBoundingClientRect().x, target: second.getBoundingClientRect().x };
  });
  expect(positions.mid).toBeGreaterThan(positions.origin);
  expect(positions.mid).toBeLessThan(positions.target);
  expect(Math.abs(positions.next - positions.mid)).toBeLessThan(1);
  await atRest(page);
  const off = group.getByRole("button", { name: "Off" });
  await expect(off).toHaveAttribute("aria-pressed", "true");
  expect(await widths()).toEqual(initial);
  expect(await off.locator("[data-slot=segment-highlight]").boundingBox()).toEqual(await off.boundingBox());

  await page.emulateMedia({ reducedMotion: "reduce" });
  await choices.first().click();
  await expect(choices.first()).toHaveAttribute("aria-pressed", "true");
  expect(
    await group
      .locator("[data-slot=segment-highlight]")
      .evaluateAll((marks) => marks.flatMap((m) => m.getAnimations()).length),
  ).toBe(0);
});

test("switch tracks and thumbs stay round beside smoothed controls", async ({ page }) => {
  await page.goto("/settings");
  await openSettingsSection(page, "This device");
  if (await page.evaluate(() => CSS.supports("corner-shape", "superellipse(1.6)"))) {
    const group = page.getByRole("group", { name: "Show typing before the host echoes it" });
    await expect(group).toHaveCSS("corner-shape", "superellipse(1.6)");
    await openSettingsSection(page, "Appearance");
    const toggle = page.getByRole("switch", { name: "Show app name" });
    await expect(toggle).toHaveCSS("corner-shape", /^(round|superellipse\(1\))$/);
    await expect(toggle.locator(".rounded-full")).toHaveCSS("corner-shape", /^(round|superellipse\(1\))$/);
  }
});
