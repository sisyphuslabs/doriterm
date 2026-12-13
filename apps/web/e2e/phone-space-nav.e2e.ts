// The phone's root tab bar (Agents · Spaces · Devices) is one bar that never changes: a space keeps it under its own views,
// and a space's views switch in place with a segment (mobile UX audit 2026-12-13, F1 and F2).
import { endStarted, openWebsite, seedWebsite, startMockupAgents } from "./capture-phone-mockup-shots.ts";
import { atRest } from "./at-rest.ts";
import { expect, test } from "./fixtures.ts";
import { clearLayouts } from "./layout-doc.ts";

test.use({ serviceWorkers: "block", viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

test.beforeEach(() => {
  clearLayouts();
  seedWebsite(startMockupAgents());
});
test.afterEach(endStarted);

test("a space keeps the root tab bar under its views, and Devices is the bar's, not the space's", async ({ page }) => {
  await openWebsite(page);
  const sections = page.getByRole("navigation", { name: "Sections" });
  await expect(sections).toBeVisible();
  await expect(page.getByRole("navigation", { name: "This space" })).toHaveCount(0);
  const views = page.getByRole("group", { name: "website views" });
  await views.getByRole("button", { name: "Files", exact: true }).tap();
  await expect(page.locator("[data-slot=phone-files]:visible")).toBeVisible();
  await expect(sections).toBeVisible();
  await expect(views.getByRole("button", { name: "Devices" })).toHaveCount(0);
  await sections.getByRole("button", { name: "Devices", exact: true }).tap();
  await expect(page.locator("[data-slot=devices-hub]:visible")).toBeVisible();
  await expect(page.getByRole("heading", { name: "website", exact: true })).toHaveCount(0);
});

test("root Files keeps Search files in the space's nav bar, and a tap opens search in place (#3777 review)", async ({
  page,
}) => {
  await openWebsite(page);
  const nav = page.locator("[data-slot=space-nav]");
  await expect(nav.getByRole("button", { name: "Search files" })).toHaveCount(0);
  await page.getByRole("group", { name: "website views" }).getByRole("button", { name: "Files", exact: true }).tap();
  await expect(page.locator("[data-slot=phone-files]:visible")).toBeVisible();
  const at = new URL(page.url()).searchParams;
  expect(at.get("fd")).toBe("/");
  await nav.getByRole("button", { name: "Search files" }).tap();
  await expect(page.getByRole("dialog", { name: "Command palette" })).toBeVisible();
  // Search opened over the space's root Files: the same space, the same folder, its nav bar still under the palette.
  const after = new URL(page.url()).searchParams;
  expect(after.get("s")).toBe(at.get("s"));
  expect(after.get("fd")).toBe("/");
  await expect(nav).toBeVisible();
});

test("a terminal opens full screen over the tab bar, and Back returns to its space", async ({ page }) => {
  await openWebsite(page);
  await page
    .getByRole("button", { name: /\bdocs\b/ })
    .first()
    .tap();
  // The terminal's own header (the one whose Back names the space), measured once its push has landed: the space's
  // header is still on screen while the terminal slides over it.
  const header = page
    .locator("header[data-titlebar]")
    .filter({ has: page.getByRole("button", { name: "Back to website" }) });
  const keys = page.getByRole("toolbar", { name: "Terminal keys" });
  await expect(header).toBeVisible({ timeout: 20_000 });
  await expect(keys).toBeVisible();
  await atRest(page);
  await expect(page.getByRole("navigation", { name: "Sections" })).toHaveCount(0);
  // Nothing sits between the key bar and the screen's foot: the terminal has the height the tab bar left.
  const bar = await keys.boundingBox();
  const top = await header.boundingBox();
  expect(bar).not.toBeNull();
  expect(844 - ((bar?.y ?? 0) + (bar?.height ?? 0))).toBeLessThan(40);
  expect(top?.y).toBe(0);
  await page.getByRole("button", { name: "Back to website" }).tap();
  await expect(page.getByRole("heading", { name: "website", exact: true })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Sections" })).toBeVisible();
});

test("a space's New tab is the + in its nav bar, and nothing floats over its tabs (audit F6)", async ({ page }) => {
  await openWebsite(page);
  const plus = page.locator("[data-slot=space-nav]").getByRole("button", { name: "New tab in website" });
  await expect(plus).toBeVisible();
  await expect(page.getByRole("main").getByRole("button", { name: "New tab in website" })).toHaveCount(0);
  await plus.tap();
  await expect(page.getByRole("navigation", { name: "Sections" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Back to website" })).toBeVisible();
});
