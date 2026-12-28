import { startShell } from "./agents.ts";
import { expect, test } from "./fixtures.ts";
import { routeHcSocket } from "./hc-socket.ts";
import { clearLayout, paneOf, seedLayout } from "./layout-doc.ts";
import { endOwnTerminals } from "./own-terminals.ts";

test.use({ serviceWorkers: "block" });
endOwnTerminals();
test.afterEach(clearLayout);

test("a split whose save has not left the page yet is still there after a reload", async ({ page }) => {
  const one = startShell("host", "reload-one");
  seedLayout([{ id: "tb-reload", root: [{ pane: "p1", terminal: one }] }]);
  const socket = await routeHcSocket(page);
  await page.goto("/");
  await expect(paneOf(page, one)).toContainText("$", { timeout: 20_000 });

  const release = socket.hold("doc.set");
  await page.getByRole("button", { name: "Split right" }).click();
  const panes = page.locator("[data-terminal]:visible");
  const addresses = (): Promise<(string | null)[]> =>
    panes.evaluateAll((shown) => shown.map((pane) => pane.getAttribute("data-terminal")));
  await expect(panes).toHaveCount(2);
  const both = await addresses();

  // The page goes before its save does: what is held goes with it.
  await page.goto("about:blank");
  release();
  await page.goto("/");
  await expect(paneOf(page, one)).toContainText("$", { timeout: 20_000 });
  await expect(panes).toHaveCount(2);
  expect(await addresses()).toEqual(both);

  // Saved by now, not only drawn: the next page has nothing written down and still shows both.
  await page.reload();
  await expect(panes).toHaveCount(2, { timeout: 20_000 });
});
