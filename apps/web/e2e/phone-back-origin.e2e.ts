// A phone terminal's Back returns to the exact screen it was opened from (the Spaces tab's space screen, or the Agents
// list), by the header's Back, the leading-edge swipe and the system Back, and again after the app is reopened.
import { devices, type Page } from "@playwright/test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { endAgent, startAgent } from "./agents.ts";
import { expect, test } from "./fixtures.ts";
import { seedSpaces } from "./layout-doc.ts";
import { atRest } from "./at-rest.ts";

const { defaultBrowserType: _engine, ...iPhone } = devices["iPhone 14"];
test.use({ ...iPhone, serviceWorkers: "block" });

const title = (page: Page, name: string) => page.getByRole("heading", { level: 1, name, exact: true });
const param = (page: Page, name: string): string | null => new URL(page.url()).searchParams.get(name);
const spacesTab = (page: Page) => page.getByRole("navigation").getByRole("button", { name: "Spaces", exact: true });

/**
 * A leading-edge swipe as touch events dispatched in the page: CDP touch input exists only in Chromium, and the swipe is
 * the iPhone app's own Back, so WebKit has to drive it too.
 */
async function edgeSwipe(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const y = 420;
    const target = document.elementFromPoint(4, y);
    if (target === null) throw new Error("nothing at the leading edge");
    const fire = (type: string, x: number): void => {
      // WebKit's Touch has no constructor outside a real touch screen: the swipe reads only the points' coordinates.
      const touch = { identifier: 1, target, clientX: x, clientY: y };
      const touches = type === "touchend" ? [] : [touch];
      const event = new Event(type, { bubbles: true, cancelable: true });
      Object.defineProperties(event, { touches: { value: touches }, changedTouches: { value: [touch] } });
      target.dispatchEvent(event);
    };
    fire("touchstart", 4);
    // Each move lands a frame after the one before it, so the swipe measures a finger's speed, not one burst.
    const moves = Array.from({ length: 12 }, (_, step) => 4 + (256 * (step + 1)) / 12);
    await moves.reduce<Promise<void>>(
      (before, x) =>
        before.then(() => {
          fire("touchmove", x);
          return new Promise((frame) => requestAnimationFrame(() => frame()));
        }),
      Promise.resolve(),
    );
    fire("touchend", 260);
  });
}

let address = "";
test.beforeEach(() => {
  address = startAgent("host", "origin", "idle", "website");
  const root = mkdtempSync(join(tmpdir(), "phone-back-origin-"));
  seedSpaces([
    {
      id: "spc-web",
      name: "website",
      folder: mkdtempSync(join(root, "website-")),
      tabs: [{ id: "tb-origin", name: "", terminal: address }],
    },
  ]);
});
test.afterEach(() => endAgent("host", address));

/** Agents -> the Spaces tab -> the website space -> its terminal. */
async function openFromSpaces(page: Page): Promise<void> {
  await page.goto("/");
  await expect(title(page, "Agents")).toBeVisible({ timeout: 20_000 });
  await spacesTab(page).click();
  await expect(title(page, "Spaces")).toBeVisible();
  await page
    .getByRole("button", { name: /^website\b/ })
    .first()
    .click();
  await expect(title(page, "website")).toBeVisible({ timeout: 10_000 });
  await page.getByRole("region", { name: "Tabs" }).getByRole("button").first().click();
  await expect(page.getByRole("button", { name: "Back to website" })).toBeVisible({ timeout: 20_000 });
}

const BACKS: Record<string, (page: Page) => Promise<void>> = {
  header: (page) => page.getByRole("button", { name: /^Back to / }).click(),
  "edge swipe": async (page) => {
    await atRest(page);
    await edgeSwipe(page);
  },
  system: async (page) => {
    await page.goBack();
  },
};

for (const [how, back] of Object.entries(BACKS)) {
  test(`Spaces -> space -> terminal, ${how} Back lands on the space, then on the Spaces tab`, async ({ page }) => {
    await openFromSpaces(page);
    await back(page);
    await expect(title(page, "website")).toBeVisible();
    expect(param(page, "v")).toBe("spaces");
    await page.getByRole("button", { name: "Back to spaces" }).click();
    await expect(title(page, "Spaces")).toBeVisible();
    await expect(title(page, "Agents")).toHaveCount(0);
  });

  test(`Agents -> terminal, ${how} Back lands on the Agents tab`, async ({ page }) => {
    await page.goto("/");
    const row = page.getByRole("button", { name: /origin/ }).first();
    await expect(row).toBeVisible({ timeout: 20_000 });
    await row.click();
    await expect(page.getByRole("button", { name: "Back to agents" })).toBeVisible({ timeout: 20_000 });
    await back(page);
    await expect(title(page, "Agents")).toBeVisible();
    expect(param(page, "v")).toBeNull();
  });
}

test("a terminal opened from Spaces still goes back to its space after the app is reopened on /", async ({
  page,
  context,
}) => {
  await openFromSpaces(page);
  // The home screen icon reopens the app on its start address; the remembered place puts the terminal back.
  const reopened = await context.newPage();
  await page.close();
  await reopened.goto("/");
  await expect(reopened.getByRole("button", { name: "Back to website" })).toBeVisible({ timeout: 20_000 });
  await reopened.getByRole("button", { name: "Back to website" }).click();
  await expect(title(reopened, "website")).toBeVisible();
  await reopened.getByRole("button", { name: "Back to spaces" }).click();
  await expect(title(reopened, "Spaces")).toBeVisible();
});
