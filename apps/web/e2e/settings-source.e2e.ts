import { atRest } from "./at-rest.ts";
import { expect, test } from "./fixtures.ts";
import { PHONE } from "./phone-key-bar.ts";

test.describe("Settings from Spaces", () => {
  test.use({ ...PHONE, serviceWorkers: "block" });

  test("the push covers the same Spaces panel that owned the gear", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: "Spaces", exact: true }).click();
    const spaces = page.locator('[data-slot="tab-panel"][data-tab="spaces"]');
    await expect(spaces).toBeVisible();
    await expect(page.locator("html[data-ready]")).toHaveCount(1);
    await atRest(page);
    const result = await spaces.evaluate(async (panel) => {
      const gear = panel.querySelector<HTMLAnchorElement>('a[href="/settings"]');
      if (!gear) throw new Error("Spaces has no Settings gear");
      const arrived = new Promise<Element>((resolve) => {
        const observer = new MutationObserver(() => {
          const sheet = document.querySelector("[data-settings-sheet]");
          if (!sheet) return;
          observer.disconnect();
          resolve(sheet);
        });
        observer.observe(document.body, { childList: true, subtree: true });
      });
      gear.click();
      const sheet = await arrived;
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const slide = sheet
        .getAnimations()
        .find((animation) => animation instanceof CSSTransition && animation.transitionProperty === "transform");
      if (!slide) throw new Error("Settings did not slide in");
      slide.pause();
      slide.currentTime = Number(slide.effect?.getTiming().duration) / 5;
      const edge = sheet.getBoundingClientRect().left;
      return {
        moving: edge > 0 && edge < innerWidth,
        visible: panel.isConnected && getComputedStyle(panel).visibility === "visible",
        selected: document.querySelector('[aria-label="Sections"] [aria-current="page"]')?.textContent,
      };
    });
    expect(result).toEqual({ moving: true, visible: true, selected: "Spaces" });
  });

  test("Back reverses parallax and shade on two consecutive interrupted Settings pushes", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: "Spaces", exact: true }).click();
    await expect(page.locator("html[data-ready]")).toHaveCount(1);
    await atRest(page);
    const workspace = page.locator("[data-workspace] > *").first();
    const interrupt = async () => {
      const frames = await workspace.evaluate(async (base) => {
        const gear = base.querySelector<HTMLAnchorElement>('[data-tab="spaces"] a[href="/settings"]');
        if (!gear) throw new Error("Spaces has no Settings gear");
        const doc = base.ownerDocument;
        const untilSheet = (open: boolean) =>
          new Promise<void>((resolve) => {
            const observer = new MutationObserver(() => {
              if (Boolean(doc.querySelector("[data-settings-sheet]")) !== open) return;
              observer.disconnect();
              resolve();
            });
            observer.observe(doc.body, { subtree: true, childList: true });
          });
        // Seek the real animations before they can finish, even when the test runner is busy.
        const frame = (progress: number, resume = false) => {
          const shade = base.querySelector(":scope > [data-shade]");
          const motions = [...base.getAnimations(), ...(shade?.getAnimations() ?? [])];
          for (const motion of motions) {
            motion.pause();
            motion.currentTime = progress * Number(motion.effect?.getTiming().duration);
          }
          const pose = {
            x: base.getBoundingClientRect().left,
            dim: shade ? Number(getComputedStyle(shade).opacity) : 0,
          };
          if (resume) for (const motion of motions) motion.play();
          return pose;
        };
        const opening = untilSheet(true);
        gear.click();
        await opening;
        const sheet = doc.querySelector("[data-settings-sheet]");
        if (!sheet) throw new Error("Settings did not open");
        for (const motion of sheet.getAnimations()) {
          motion.pause();
          motion.currentTime = 0.2 * Number(motion.effect?.getTiming().duration);
        }
        const edge = sheet.getBoundingClientRect().left;
        const covered = frame(0.2);
        const closing = untilSheet(false);
        history.back();
        await closing;
        const start = frame(0);
        const midway = frame(0.2, true);
        return { covered, start, midway, sliding: edge > 0 && edge < innerWidth };
      });
      const { covered, start, midway } = frames;
      expect(frames.sliding).toBe(true);
      expect(covered.x).toBeLessThan(0);
      expect(covered.dim).toBeGreaterThan(0);
      expect(start.x).toBeCloseTo(covered.x, 1);
      expect(start.dim).toBeCloseTo(covered.dim, 3);
      expect(midway.x).toBeGreaterThan(start.x);
      expect(midway.x).toBeLessThan(0);
      expect(midway.dim).toBeLessThan(start.dim);
      expect(midway.dim).toBeGreaterThan(0);
      await atRest(page);
    };
    await test.step("first interruption", interrupt);
    await test.step("second interruption on the same screen", interrupt);
  });
});

test("the desktop Settings dialog scales around the control that opened it", async ({ page }) => {
  await page.goto("/");
  const gear = page.getByRole("link", { name: /^Settings/ }).first();
  const source = await gear.evaluate((element) => {
    const box = element.getBoundingClientRect();
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  });
  await gear.click();
  const dialog = page.locator("[data-settings-dialog]");
  await expect(dialog).toBeVisible();
  await atRest(page);
  const pivot = await dialog.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const [x, y] = getComputedStyle(element).transformOrigin.split(" ").map(parseFloat);
    return { x: box.x + Number(x), y: box.y + Number(y) };
  });
  expect(pivot.x).toBeCloseTo(source.x, 0);
  expect(pivot.y).toBeCloseTo(source.y, 0);
});
