// A new device whose host asks its owner first: it shows six digits and waits, and says how the wait ended.
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";
import { type FakeRelayHost, startFakeRelayHost } from "./relay-route.ts";

test.use({ serviceWorkers: "block" });

const DIGITS = /^\d{3} \d{3}$/;
let host: FakeRelayHost;
test.beforeEach(async () => {
  host = await startFakeRelayHost();
});
test.afterEach(() => host.stop());

/** Opens an asking invite up to the digits. */
async function waits(page: Page, observer?: Parameters<FakeRelayHost["route"]>[1]): Promise<string> {
  await host.route(page, observer);
  await page.goto(await host.askingLink());
  await page.getByRole("button", { name: "They match" }).click({ timeout: 30_000 });
  const digits = page.locator("[data-waiting-digits]");
  await expect(digits).toHaveText(DIGITS, { timeout: 30_000 });
  return digits.innerText();
}

test("the digits it shows let it in, and its terminals open", async ({ page }) => {
  const digits = await waits(page);
  await expect(page.getByRole("heading", { name: "Waiting for approval" })).toBeVisible();
  await expect(page.getByText(/^(10:00|9:\d\d) left$/)).toBeVisible();
  expect(
    await page.evaluate(() => JSON.stringify([location.href, { ...localStorage }, { ...sessionStorage }])),
  ).not.toContain(digits);
  const pending = await host.pendingJoin();
  expect(pending.code).toBe("");
  await host.answerJoin(pending.nonce, digits, true);
  await expect(page.getByRole("status").getByText("Paired")).toBeVisible({ timeout: 30_000 });
  await page
    .getByRole("link", { name: "Open terminals" })
    .or(page.getByRole("button", { name: "Open terminals" }))
    .click();
  await expect(page.getByRole("button", { name: "New terminal" }).first()).toBeVisible({ timeout: 30_000 });
});

test("a no from the owner is told as a no, and the same invite is spent at once", async ({ page, context }) => {
  const link = await host.askingLink();
  await host.route(page);
  await page.goto(link);
  await page.getByRole("button", { name: "They match" }).click({ timeout: 30_000 });
  await expect(page.locator("[data-waiting-digits]")).toHaveText(DIGITS, { timeout: 30_000 });
  const other = await context.newPage();
  await host.route(other);
  await other.goto(link);
  await other.getByRole("button", { name: "They match" }).click({ timeout: 30_000 });
  await expect(other.getByText("This invite was used already or has ended.")).toBeVisible({ timeout: 30_000 });
  await host.answerJoin((await host.pendingJoin()).nonce, "", false);
  await expect(page.getByText("This device was not let in: the owner said no.")).toBeVisible({ timeout: 30_000 });
});

test("a line lost while it waits, and a wait it gives up, are told apart from a no", async ({ page }) => {
  // The page races several sockets for one session, so all of them go.
  const open: ((code: number, reason: string) => void)[] = [];
  await waits(page, { opened: (socket) => open.push(socket.drop) });
  for (const drop of open) drop(4008, "blip");
  await expect(page.getByText("The connection was lost while waiting")).toBeVisible({ timeout: 30_000 });
  await page.goto(await host.askingLink());
  await page.getByRole("button", { name: "They match" }).click({ timeout: 30_000 });
  await expect(page.locator("[data-waiting-digits]")).toHaveText(DIGITS, { timeout: 30_000 });
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByText("You stopped waiting")).toBeVisible({ timeout: 30_000 });
});
