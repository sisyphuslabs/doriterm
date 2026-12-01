// The phone terminal header and the other agents that need you. Q's photo (P3, P4, #3197) keeps a phone's header to Back,
// the agent's badge, the title over its place, the split and the menu, so below 430 px #2863's compact pill gives way: a
// dot on Back says another agent needs you (its name says how many), and the session menu opens the next of them. A
// wider screen still shows the pill.
import type { Locator, Page } from "@playwright/test";
import { agentRow, endAgent, startAgent, startShell } from "./agents.ts";
import { expect, laidOutBox, test } from "./fixtures.ts";
import { routeHcSocket } from "./hc-socket.ts";
import { PHONE } from "./phone-key-bar.ts";

// The service worker reloads the page once it takes control; only pwa.e2e.ts tests it.
test.use({ ...PHONE, serviceWorkers: "block" });

const header = (page: Page) => page.getByRole("banner");

// The spec seeds its own shell and a blocked agent, so it never depends on what other specs leave running.
const TAG = "pny-" + Date.now().toString(36);
let seeded: string[] = [];
test.afterEach(() => {
  for (const address of seeded) endAgent("host", address);
  seeded = [];
});

/** Seeds a shell and a blocked agent, opens the shell, and returns how many agents need you (the Needs you count). */
async function openShellBesideBlocked(page: Page, suffix: string): Promise<number> {
  seeded = [startShell("host", `${TAG}-${suffix}-shell`), startAgent("host", `${TAG}-${suffix}-wait`, "blocked")];
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Agents" })).toBeVisible({ timeout: 20_000 });
  const needsYouSection = page.getByRole("region", { name: "Needs you", exact: true });
  await expect(needsYouSection).toBeVisible({ timeout: 20_000 });
  const totalBlocked = Number(((await needsYouSection.locator("header [data-numeric]").textContent()) ?? "").trim());
  expect(totalBlocked).toBeGreaterThanOrEqual(1);

  await agentRow(page, `${TAG}-${suffix}-shell`, false).click();
  await expect(page.locator("[data-terminal]")).toContainText("$", { timeout: 15_000 });
  return totalBlocked;
}

// The header's second line also says Reconnecting while the host link is down (#2887): it takes the place of the space
// and machine, and the header neither grows nor scrolls sideways.
for (const width of [390, 320]) {
  test(`at ${width} px a dropped link reads Reconnecting under the title, and the header keeps its height and width`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 800 });
    const socket = await routeHcSocket(page);
    await openShellBesideBlocked(page, `${width}-relink`);
    const bar = header(page);
    await expectOneTitleLine(bar);
    const before = (await laidOutBox(bar)).height;

    await socket.drop(true);
    await expect(bar.locator("[data-header-reconnecting]")).toBeVisible({ timeout: 5_000 });
    await expectOneTitleLine(bar);
    await expect.poll(async () => (await laidOutBox(bar)).height).toBe(before);
    expect(await bar.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);

    socket.restore();
    await expect(bar.locator("[data-header-reconnecting]")).toHaveCount(0, { timeout: 20_000 });
  });
}

/** The title keeps one line, ending in an ellipsis where it does not fit, so the terminal keeps its rows (#2865). */
async function expectOneTitleLine(bar: Locator): Promise<void> {
  const lines = await bar.locator("[data-title-lines]").evaluate((el) => (el.textContent ?? "").split("\n"));
  expect(lines).toHaveLength(1);
}

test("at 390 px Back carries a dot for the others that need you, and the session menu opens the next of them", async ({
  page,
}) => {
  const totalBlocked = await openShellBesideBlocked(page, "390-longtitle");

  const bar = header(page);
  await expect(bar.getByRole("button", { name: /needs you, open the next$/ })).toBeHidden();
  const others = `${totalBlocked} other${totalBlocked === 1 ? "" : "s"} need${totalBlocked === 1 ? "s" : ""} you`;
  await expect(bar.getByRole("button", { name: new RegExp(`^Back.*, ${others}$`) })).toBeVisible();
  await expect(bar.locator("[data-back-needs-you]")).toBeVisible();
  await expectOneTitleLine(bar);
  // The 32-character title is wider than its column: it ends in an ellipsis instead of taking a second line.
  await expect(bar.locator("[data-title-lines]")).toHaveText(/\u2026$/);
  expect(await bar.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);

  await bar.getByRole("button", { name: /^Session actions for / }).tap();
  await page.getByRole("button", { name: /^Open the next agent that needs you/ }).tap();
  // It opens a blocked agent: the header no longer names the shell.
  await expect(bar.getByRole("heading", { level: 1, name: TAG + "-390-longtitle-shell", exact: true })).toHaveCount(0, {
    timeout: 15_000,
  });
});

test("on a screen 480 px wide the header keeps the compact needs-you pill, a full touch target that opens the next", async ({
  page,
}) => {
  await page.setViewportSize({ width: 480, height: 900 });
  const totalBlocked = await openShellBesideBlocked(page, "480");

  const bar = header(page);
  const pill = bar.getByRole("button", { name: `${totalBlocked} needs you, open the next`, exact: true });
  await expect(pill).toBeVisible();
  await expect(bar.locator("[data-back-needs-you]")).toBeHidden();
  const hitBox = await pill.evaluate((el) => {
    const after = getComputedStyle(el, "::after");
    return { width: Number.parseFloat(after.width), height: Number.parseFloat(after.height) };
  });
  expect(hitBox.width).toBeGreaterThanOrEqual(44);
  expect(hitBox.height).toBeGreaterThanOrEqual(44);
  expect(await bar.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);

  await pill.tap();
  await expect(bar.getByRole("heading", { level: 1, name: TAG + "-480-shell", exact: true })).toHaveCount(0, {
    timeout: 15_000,
  });
});

// DESIGN.md (e): 320 px is the tight case. With Back, the badge, the split and the session menu, the header still fits
// the width and the title column keeps at least 96 px.
test("at 320 px the phone header fits its width and the title column keeps at least 96 px", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await openShellBesideBlocked(page, "320");

  const bar = header(page);
  expect(await bar.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await expectOneTitleLine(bar);
  const title = bar.getByRole("heading", { level: 1, name: TAG + "-320-shell", exact: true });
  const split = bar.getByRole("button", { name: "Split pane" });
  const [titleBox, splitBox, barBox] = [await laidOutBox(title), await laidOutBox(split), await laidOutBox(bar)];
  expect(titleBox.width).toBeGreaterThanOrEqual(96);
  expect(titleBox.x + titleBox.width).toBeLessThanOrEqual(splitBox.x);
  expect(splitBox.x + splitBox.width).toBeLessThanOrEqual(barBox.x + barBox.width);
});
