// #3704: the phone's Settings sheet is a push (DESIGN.md 6): it slides in over the real workspace, which moves a third of
// the way off and dims under it. The workspace sunk below the sheet for the push was painted over by body's own
// background, so the sheet slid in over an empty page.
import { devices, type Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";

const { defaultBrowserType: _engine, ...iphone } = devices["iPhone 14"];
test.use({ ...iphone, viewport: { width: 390, height: 844 }, serviceWorkers: "block" });

/** Opens Settings and holds every animation two frames into the push; returns where the arriving sheet's edge is. */
const holdMidPush = (page: Page) =>
  page.evaluate(async () => {
    document.querySelector<HTMLAnchorElement>('a[href="/settings"]')?.click();
    const sheet = await new Promise<Element>((resolve) => {
      const seen = new MutationObserver(() => {
        const now = document.querySelector("[data-settings-sheet]");
        if (now === null) return;
        seen.disconnect();
        resolve(now);
      });
      seen.observe(document.body, { childList: true, subtree: true });
    });
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    for (const each of document.getAnimations()) each.pause();
    return sheet.getBoundingClientRect().left;
  });

/** How many colours a PNG holds: one for an empty page, many where text is drawn. */
const coloursIn = (page: Page, png: Buffer) =>
  page.evaluate(async (base64) => {
    const blob = await (await fetch(`data:image/png;base64,${base64}`)).blob();
    const image = await createImageBitmap(blob);
    const canvas = new OffscreenCanvas(image.width, image.height);
    const context = canvas.getContext("2d");
    if (context === null) return 0;
    context.drawImage(image, 0, 0);
    const { data } = context.getImageData(0, 0, image.width, image.height);
    const seen = new Set<number>();
    for (let at = 0; at < data.length; at += 4)
      seen.add(((data[at] ?? 0) << 16) | ((data[at + 1] ?? 0) << 8) | (data[at + 2] ?? 0));
    return seen.size;
  }, png.toString("base64"));

test("Settings slides in over the workspace, never over an empty page", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("link", { name: /^Settings/ }).first()).toBeVisible({ timeout: 20_000 });
  await expect(page.locator("html[data-ready]")).toHaveCount(1);
  const edge = await holdMidPush(page);
  expect(edge, "the sheet is still arriving").toBeGreaterThan(40);
  // The workspace's header (its title and buttons) sits in the strip the sheet has not covered yet.
  const strip = await page.screenshot({ clip: { x: 0, y: 0, width: Math.floor(edge) - 2, height: 160 } });
  expect(await coloursIn(page, strip), "the strip beside the arriving sheet shows the workspace").toBeGreaterThan(8);
});
