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

for (const { name, width, height } of [
  { name: "desktop", width: 1440, height: 900 },
  { name: "phone", width: 390, height: 844 },
])
  test(`once let in, its pairing is told above the devices on ${name} until it is put away there`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width, height });
    const digits = await waits(page);
    await host.answerJoin((await host.pendingJoin()).nonce, digits, true);
    await expect(page.getByRole("status").getByText("Paired")).toBeVisible({ timeout: 30_000 });
    // Within the app: a load would connect the page to this suite's own host again.
    const show = (path: string) =>
      page.evaluate((to) => {
        history.pushState({}, "", to);
        dispatchEvent(new PopStateEvent("popstate"));
      }, path);
    const listed = page.getByText("These devices reach this computer's terminals.", { exact: false });
    const notice = page.locator("[data-pairing-notice]");
    await show("/settings#device");
    // The host writes its documents every 10 s.
    await expect(notice).toHaveCount(1, { timeout: 40_000 });
    await expect(notice).toContainText(/A device that calls itself ".+" was paired/);
    await expect(notice).toContainText("To disconnect, do it on this computer or in the desktop app.");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: info.outputPath(`pairing-notice-${name}.png`) });
    await notice.getByRole("button", { name: "Dismiss" }).click();
    await expect(notice).toHaveCount(0);
    await show("/");
    await expect(listed).toHaveCount(0);
    await show("/settings#device");
    // The list of devices comes from the same document, so the notice would be here with it.
    await expect(listed).toBeVisible({ timeout: 40_000 });
    await expect(notice).toHaveCount(0);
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
