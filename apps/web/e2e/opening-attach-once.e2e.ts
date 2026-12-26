import type { Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { atRest } from "./at-rest.ts";
import { E2E_HOST_ENV } from "./config.ts";
import { gridSize } from "./core-size.ts";
import { expect, openNewTerminal, test } from "./fixtures.ts";
import { type HcSocket, routeHcSocket } from "./hc-socket.ts";
import { readSavedEnv } from "./saved-env.ts";

test.use({ serviceWorkers: "block", viewport: { width: 1280, height: 820 } });

const requests = (link: HcSocket, method: string): string[] =>
  link.sent().filter((text) => text.includes(`"method":"${method}"`));

/**
 * Opens a terminal whose run is answered only once its view is up: the feed lists it first, so the view mounts before
 * the page has the run's answer (#4695).
 */
async function openBeforeRunAnswers(page: Page, link: HcSocket): Promise<void> {
  const runs = requests(link, "terminal.run").length;
  const answers = (text: string): boolean => {
    const id = /"id":(\d+)/.exec(requests(link, "terminal.run")[runs] ?? "")?.[1];
    return id !== undefined && text.includes('"result"') && new RegExp(`"id":${id}[,}]`).test(text);
  };
  const release = link.holdFromHost(answers);
  await openNewTerminal(page);
  release();
}

/** Opens one, narrows and widens its pane, then ends it, so the page is back to no terminal open. */
async function openFitAndEnd(page: Page, link: HcSocket): Promise<void> {
  await openBeforeRunAnswers(page, link);
  const term = page.locator('[data-focused="true"] [data-terminal]');
  const edge = page.getByRole("separator", { name: "Resize sidebar" });
  await atRest(page);
  const before = await gridSize(term);
  await edge.press("Enter");
  await atRest(page);
  await expect.poll(() => gridSize(term)).not.toBe(before);
  await edge.press("Enter");
  await atRest(page);
  await expect.poll(() => gridSize(term)).toBe(before);
  const { hc, env } = readSavedEnv(E2E_HOST_ENV);
  execFileSync(hc, ["kill", (await term.getAttribute("data-terminal")) ?? ""], { env: { ...process.env, ...env } });
  await expect(page.getByText("No terminal open")).toBeVisible({ timeout: 20_000 });
}

test("a terminal whose view is up before its run answers is attached once and keeps fitting its pane (#4695)", async ({
  page,
}) => {
  const link = await routeHcSocket(page);
  await page.goto("/");
  // The first terminal of a page has no size to go ahead with; the next goes ahead at the first one's. Only a page with
  // no terminal open shows a new one before its run answers, so the first ends before the next opens.
  await openFitAndEnd(page, link);
  expect(requests(link, "terminal.attach")).toHaveLength(1);
  await openFitAndEnd(page, link);
  const attaches = requests(link, "terminal.attach");
  expect(attaches).toHaveLength(2);
  expect(attaches.filter((text) => text.includes('"cols":80,"rows":24'))).toEqual([]);
});
