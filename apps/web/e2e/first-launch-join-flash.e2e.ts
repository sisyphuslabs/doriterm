// At launch the app reads what this device is joined to (its mesh memberships, in IndexedDB) before it connects. Until
// that read finishes the app does not know whether to show the workspace or Join a mesh, so it shows neither: a device
// that is joined never draws Join a mesh, not even for a frame, and one that is not goes straight to it.
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";

// The service worker reloads the page once it takes control; only pwa.e2e.ts tests it.
test.use({ serviceWorkers: "block" });

const JOIN = { name: "Join a mesh", exact: true };
const STARTING = { name: "Starting Doriterm", exact: true };

/**
 * Holds the lock the app's start-up read of its memberships takes, from before the app's first script runs, so that read
 * cannot finish until the test releases it. Every change to the page meanwhile is watched, so a Join a mesh heading that
 * is drawn and taken away again is still recorded: mutation records are delivered before the browser paints.
 */
const holdStartup = (page: Page) =>
  page.addInitScript(() => {
    const held = Promise.withResolvers<void>();
    void navigator.locks.request("doriface-mesh-bundle", () => held.promise);
    Reflect.set(window, "releaseStartup", held.resolve);
    Reflect.set(window, "joinDrawn", false);
    new MutationObserver(() => {
      for (const heading of document.querySelectorAll("h1")) {
        if (heading.textContent === "Join a mesh") Reflect.set(window, "joinDrawn", true);
      }
    }).observe(document, { subtree: true, childList: true, characterData: true });
  });

const releaseStartup = (page: Page) =>
  page.evaluate(() => Reflect.apply(Reflect.get(window, "releaseStartup"), window, []));
const joinDrawn = (page: Page) => page.evaluate(() => Reflect.get(window, "joinDrawn") === true);

/** Nothing in storage: the fixture seeds this computer's settings first, and this runs after it, before the app reads. */
const emptyStorage = (page: Page) => page.addInitScript(() => localStorage.removeItem("doriface.connection"));

test("a joined device shows a neutral start until it knows, then the workspace, and never Join a mesh", async ({
  page,
}) => {
  await holdStartup(page);
  await page.goto("/");

  // The app has drawn its first frames, and what it draws while it cannot know yet is the neutral start.
  await expect(page.getByRole("status", STARTING)).toBeAttached();
  expect(await joinDrawn(page)).toBe(false);

  await releaseStartup(page);
  await expect(page.getByRole("heading", { name: "Agents" })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("status", STARTING)).toHaveCount(0);
  expect(await joinDrawn(page)).toBe(false);
});

test("a device that is not joined lands on Join a mesh once the app knows", async ({ page }) => {
  await emptyStorage(page);
  await holdStartup(page);
  await page.goto("/");

  await expect(page.getByRole("status", STARTING)).toBeAttached();
  expect(await joinDrawn(page)).toBe(false);

  await releaseStartup(page);
  await expect(page.getByRole("heading", JOIN)).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole("status", STARTING)).toHaveCount(0);
});
