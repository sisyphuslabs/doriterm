import type { Page } from "@playwright/test";
import { isJsonObject, MESH_STATUS_DOC } from "@doriface/protocol";
import { updateCoreDoc } from "./core-doc.ts";
import { expect, openNewTerminal, test } from "./fixtures.ts";
import { resetMeshDocs } from "./mesh-reset.ts";
import { routeHcSocket } from "./hc-socket.ts";
import { endOwnTerminals } from "./own-terminals.ts";

// The service worker reloads the page once it takes control; only pwa.e2e.ts tests it.
test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } });

endOwnTerminals();

const bar = (page: Page) => page.getByRole("contentinfo");
const connected = (page: Page) => bar(page).getByText("Connected", { exact: true });
const uplinkIs = (uplink: unknown): void =>
  updateCoreDoc(MESH_STATUS_DOC, (current) => (isJsonObject(current) ? { ...current, uplink } : current));

test("the status bar says Connected while the session is healthy, and only then (#1456)", async ({ page }) => {
  const socket = await routeHcSocket(page);
  await page.goto("/");
  await openNewTerminal(page);
  await expect(connected(page)).toBeVisible({ timeout: 15_000 });
  // The place reads as one breadcrumb: machine, then space, with a separator a screen reader skips.
  await expect(bar(page).locator("[data-status-place-separator]")).toHaveAttribute("aria-hidden", "true");

  await socket.drop(true);
  // Past the 10 s a lost link goes unsaid (reconnect-status.tsx LINK_NOTICE_TIMING).
  await expect(page.getByRole("status").filter({ hasText: "Reconnecting" })).toBeVisible({ timeout: 20_000 });
  await expect(connected(page)).toHaveCount(0);

  socket.restore();
  await expect(page.getByRole("status").filter({ hasText: "Reconnecting" })).toBeHidden({ timeout: 15_000 });
  await expect(connected(page)).toBeVisible();
});

test("while this machine's host is out of the mesh, the bar says Mesh offline with why, never Connected (#2378)", async ({
  page,
}) => {
  try {
    await page.goto("/");
    await openNewTerminal(page);
    await expect(connected(page)).toBeVisible({ timeout: 15_000 });

    const since = new Date(Date.now() - 5 * 60_000).toISOString();
    uplinkIs({
      state: "stopped",
      since,
      reason: "4409: another doriface-host with this identity took over the uplink",
    });
    const offline = bar(page).locator("[data-mesh-offline]");
    await expect(offline).toHaveAttribute("data-mesh-offline", "stopped");
    await expect(offline).toHaveAttribute("title", /4409: another doriface-host/);
    await expect(connected(page)).toHaveCount(0);

    uplinkIs({ state: "up", since: new Date().toISOString(), reason: null });
    await expect(connected(page)).toBeVisible();
    await expect(offline).toHaveCount(0);
  } finally {
    resetMeshDocs({ open: false });
  }
});
