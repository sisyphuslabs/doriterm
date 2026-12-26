import { devices, type Page } from "@playwright/test";
import { E2E_WEB_PORT } from "./config.ts";
import { expect, test } from "./fixtures.ts";
import { TELEMETRY_PREFERENCES_KEY } from "./telemetry-choice.ts";

const ORIGIN = `http://127.0.0.1:${E2E_WEB_PORT}`;
const OPTED_IN_CRASH_REPORTS = {
  cookies: [],
  origins: [
    {
      origin: ORIGIN,
      localStorage: [
        {
          name: TELEMETRY_PREFERENCES_KEY,
          value: JSON.stringify({ consent: "accepted", analyticsEnabled: true, crashReportingEnabled: true }),
        },
        { name: "doriface.telemetry.asked.v1", value: "1" },
      ],
    },
  ],
};

test.use({ serviceWorkers: "block", storageState: OPTED_IN_CRASH_REPORTS });

const questionOf = (page: Page) => page.getByRole("dialog", { name: "Count errors better?" });

const storedPreferences = (page: Page): Promise<Record<string, unknown>> =>
  page.evaluate(
    (key) => JSON.parse(localStorage.getItem(key) ?? "{}") as Record<string, unknown>,
    TELEMETRY_PREFERENCES_KEY,
  );

test("an opted-in install is asked once; Escape declines and it does not come back after a reload", async ({
  page,
}) => {
  await page.addInitScript(() => Reflect.set(globalThis, "__DORITERM_TELEMETRY_ENABLED__", true));
  await page.goto("/");
  const question = questionOf(page);
  await expect(question).toBeVisible();
  await expect(question.getByRole("button", { name: "Allow the id" })).toBeVisible();
  await expect(question.getByRole("button", { name: "No, keep it as it is" })).toBeVisible();
  await expect(
    question.getByText(
      "Crash reports don't show whether an error hits one computer or many. If you agree, they carry a random id made for crash reports only. It isn't linked to your usage analytics, your name or your account. If you don't, crash reports go on as before.",
    ),
  ).toBeVisible();

  await page.keyboard.press("Escape");
  await expect(question).toHaveCount(0);
  await expect
    .poll(() => storedPreferences(page))
    .toMatchObject({
      consent: "accepted",
      analyticsEnabled: true,
      crashReportingEnabled: true,
      crashId: "declined",
    });

  await page.reload();
  await expect(page.getByRole("button").first()).toBeVisible();
  await expect(question).toHaveCount(0);
});

test("Allow the id stores agreed and the question does not come back after a reload", async ({ page }) => {
  await page.addInitScript(() => Reflect.set(globalThis, "__DORITERM_TELEMETRY_ENABLED__", true));
  await page.goto("/");
  const question = questionOf(page);
  await expect(question).toBeVisible();
  await question.getByRole("button", { name: "Allow the id" }).click();
  await expect(question).toHaveCount(0);
  await expect
    .poll(() => storedPreferences(page))
    .toMatchObject({
      crashReportingEnabled: true,
      crashId: "agreed",
    });

  await page.reload();
  await expect(page.getByRole("button").first()).toBeVisible();
  await expect(question).toHaveCount(0);
});

test("an Enter or Space typed as the question appears does not answer it, and Tab reaches the buttons", async ({
  page,
}) => {
  await page.addInitScript(() => Reflect.set(globalThis, "__DORITERM_TELEMETRY_ENABLED__", true));
  await page.goto("/");
  const question = questionOf(page);
  await expect(question).toBeVisible();

  await page.keyboard.press("Enter");
  await page.keyboard.press("Space");
  await expect(question).toBeVisible();
  expect((await storedPreferences(page))["crashId"]).toBeUndefined();

  await page.keyboard.press("Tab");
  await expect(question.getByRole("button", { name: "No, keep it as it is" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(question.getByRole("button", { name: "Allow the id" })).toBeFocused();
  await question.getByRole("button", { name: "No, keep it as it is" }).click();
  await expect(question).toHaveCount(0);
  await expect.poll(() => storedPreferences(page)).toMatchObject({ crashId: "declined" });
});

test.describe("phone width", () => {
  const { defaultBrowserType: _browser, ...phone } = devices["iPhone 14"];
  test.use({ ...phone, viewport: { width: 390, height: 844 } });

  test("the question fits at phone width and can be answered with a tap", async ({ page }) => {
    await page.addInitScript(() => Reflect.set(globalThis, "__DORITERM_TELEMETRY_ENABLED__", true));
    await page.goto("/");
    const question = questionOf(page);
    await expect(question).toBeVisible();
    const box = await question.boundingBox();
    expect(box).not.toBeNull();
    expect(box?.x ?? 0).toBeGreaterThanOrEqual(0);
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(390);
    expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);
    await question.getByRole("button", { name: "Allow the id" }).click();
    await expect(question).toHaveCount(0);
    await expect.poll(() => storedPreferences(page)).toMatchObject({ crashId: "agreed" });
  });
});
