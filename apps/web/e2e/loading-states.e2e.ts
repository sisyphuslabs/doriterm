import { endAgent, startShell } from "./agents.ts";
import { E2E_HOST_PORT } from "./config.ts";
import { expect, openNewTerminal, test } from "./fixtures.ts";
import { routeHcSocket } from "./hc-socket.ts";
import { clearLayout, seedLayout } from "./layout-doc.ts";

// The service worker reloads the page once it takes control; only pwa.e2e.ts tests it.
test.use({ serviceWorkers: "block" });

test("while the saved layout loads, the desktop says so instead of 'No terminal open' (#482)", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const socket = await routeHcSocket(page);
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  const address = (await terminal.getAttribute("data-terminal")) ?? "";

  // On a device that remembers nothing of this core: one that does draws its tabs at once (#3232, reload-remembers.e2e.ts).
  await page.addInitScript(() => void indexedDB.deleteDatabase("doriface-screens"));
  const release = socket.hold("doc.get", "machine.list");
  await page.reload();
  // The core has listed its terminals (the status bar counts the open one) while the layout is still unanswered.
  await expect(page.getByText(/^1 terminal$/)).toBeVisible();
  await expect(page.getByRole("status", { name: "Restoring your tabs" })).toBeVisible();
  await expect(page.getByText("No terminal open")).toHaveCount(0);

  release();
  await expect(page.locator(`[data-terminal="${address}"]`)).toBeVisible();
  await expect(page.getByRole("status", { name: "Restoring your tabs" })).toHaveCount(0);
  await expect(page.getByText("No terminal open")).toHaveCount(0);
});

test("a terminal waiting on its attach says it is opening, and the pane is busy until it attaches (#483)", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const socket = await routeHcSocket(page);
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  const address = (await terminal.getAttribute("data-terminal")) ?? "";

  const release = socket.hold("terminal.attach");
  await page.reload();
  // The reload boots the workspace again: it reconnects to the host and lists its terminals before the pane can mount,
  // which took over 5 s on a loaded host (#2053). Wait for that boot, the status bar's count of the open terminal, with
  // the budget this file gives every fresh load.
  await expect(page.getByText(/^1 terminal$/)).toBeVisible({ timeout: 20_000 });
  const pane = page.locator(`[data-terminal="${address}"]`);
  await expect(pane).toBeVisible();
  const opening = page.getByRole("status", { name: "Opening terminal" });
  await expect(opening).toBeVisible();
  await expect(pane.locator("xpath=..")).toHaveAttribute("aria-busy", "true");
  const before = await pane.boundingBox();

  release();
  await expect(opening).toHaveCount(0);
  await expect(pane.locator("xpath=..")).not.toHaveAttribute("aria-busy", "true");
  await expect(pane).toContainText("$");
  // The opening state sat over the grid: the terminal kept its size when it went away.
  expect(await pane.boundingBox()).toEqual(before);
});

// #2768 (supersedes #1498's "say it at once"): a wait under a second shows nothing at all, so a quick one never flashes;
// past a second its words and spinner come together, and a status keeps its accessible name from the start.
test.describe("loading feedback waits a second before it shows (#1498, #2768)", () => {
  const started: string[] = [];

  test.afterEach(() => {
    clearLayout();
    for (const address of started.splice(0)) endAgent("host", address);
  });

  test("a terminal that is still opening shows nothing for a second, then shows its inward cipher field with sr-only status and no center pill", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const socket = await routeHcSocket(page);
    await page.goto("/");
    // Fake time starts once the workspace is on screen; the tab this watcher opens arrives by the host's own document.
    await expect(page.getByRole("button", { name: "New tab" })).toBeVisible({ timeout: 20_000 });
    // The clock starts at an instant taken before it is installed and pauses a second past the runner's own now, so
    // the page's clock cannot have passed the target unless the pause takes over a second to reach it (#1976).
    await page.clock.install({ time: Date.now() });
    await page.clock.pauseAt(Date.now() + 1_000);

    const address = startShell("host", "load-opening");
    started.push(address);
    const release = socket.hold("terminal.attach");
    seedLayout([{ id: "tb-load-open", root: [{ pane: "p-load-open", terminal: address }] }]);

    const opening = page.getByRole("status", { name: "Opening terminal" });
    await expect(opening).toBeAttached({ timeout: 20_000 });
    const matrix = opening.locator('[data-slot="terminal-opening-matrix"]');
    const srText = opening.getByText("Opening…");
    await expect(matrix).toHaveCount(0);
    await expect(srText).toHaveCount(0);
    await page.clock.runFor(500);
    await expect(matrix).toHaveCount(0);
    await expect(opening.locator('[data-slot="terminal-opening-pill"]')).toHaveCount(0);
    await page.clock.runFor(500);
    await expect(matrix).toBeVisible();
    await expect(srText).toBeAttached();
    await expect(opening.locator('[data-slot="terminal-opening-pill"]')).toHaveCount(0);
    await expect(opening.locator('[data-slot="spinner"]')).toHaveCount(0);

    // Once shown it stays half a second, even when the attach is answered right after (review of #2775): no 50 ms blink.
    await page.clock.runFor(50);
    release();
    // The attach is answered: the pane is no longer busy (set from the attach itself, not from a timer).
    await expect(page.locator(`[data-terminal="${address}"]`).locator("xpath=..")).not.toHaveAttribute(
      "aria-busy",
      "true",
      { timeout: 20_000 },
    );
    await expect(matrix).toBeVisible();
    await page.clock.runFor(449);
    await expect(matrix).toBeVisible();
    await page.clock.runFor(1);
    await expect(opening).toHaveCount(0);
  });

  test("a connect that stays unanswered shows nothing for a second, then names the session with a spinner", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    // A socket that never opens holds the screen in its connecting state long enough to watch the wait itself.
    await page.routeWebSocket(`ws://127.0.0.1:${E2E_HOST_PORT}/v1/hc`, () => {});
    await page.clock.install({ time: Date.now() });
    await page.clock.pauseAt(Date.now() + 1_000);
    await page.goto("/");

    const title = page.getByText("Connecting to your host");
    await expect(page.locator("main")).toBeAttached({ timeout: 20_000 });
    await expect(title).toHaveCount(0);
    await page.clock.runFor(500);
    await expect(title).toHaveCount(0);
    await expect(page.locator('[data-slot="spinner"]')).toHaveCount(0);
    await page.clock.runFor(500);
    await expect(title).toBeVisible();
    await expect(page.getByText("Opening the session.")).toBeVisible();
    await expect(page.locator('[data-slot="spinner"]')).toBeVisible();
  });

  test("while the workspace's code loads, a quiet status fills the screen at once and its words come after a second", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await routeHcSocket(page);
    const { promise: held, resolve: release } = Promise.withResolvers<void>();
    await page.route(/\/assets\/workspace-[^/]+\.js$/, async (route) => {
      await held;
      await route.continue();
    });
    // Fake time before the first load, so the wait the fallback starts can be watched without sleeping.
    await page.clock.install({ time: Date.now() });
    await page.clock.pauseAt(Date.now() + 1_000);
    await page.goto("/");

    const loading = page.getByRole("status", { name: "Loading the workspace" });
    // The status fills the screen from the first frame (its background), named for assistive tech, but says nothing yet.
    await expect(loading).toBeVisible({ timeout: 20_000 });
    const text = loading.getByText("Loading the workspace…");
    await expect(text).toHaveCount(0);
    await page.clock.runFor(500);
    await expect(text).toHaveCount(0);
    await page.clock.runFor(500);
    await expect(text).toBeVisible();
    await expect(loading.locator('[data-slot="spinner"]')).toBeVisible();
    const box = await loading.boundingBox();
    expect(box).toMatchObject({ width: 1440, height: 900 });

    release();
    await expect(loading).toHaveCount(0, { timeout: 20_000 });
    await expect(page.getByRole("button", { name: "New tab" })).toBeVisible({ timeout: 20_000 });
  });
});
