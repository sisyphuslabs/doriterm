import { expect, openNewTerminal, test } from "./fixtures.ts";
import { pressShortcut } from "./platform-keys.ts";
import { leaveEndAsReader } from "./reader-scroll.ts";
import { closeSettings } from "./terminal-settings.ts";

// The service worker reloads the page once it takes control; only pwa.e2e.ts tests it.
test.use({ serviceWorkers: "block" });

test("font-size and cursor-style apply to an open terminal", async ({ page }) => {
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  const mounted = await terminal.elementHandle();
  if (mounted === null) throw new Error("no terminal element");
  const fontSize = () => mounted.evaluate((el) => getComputedStyle(el).getPropertyValue("--term-font-size").trim());
  expect(await fontSize()).toBe("13pt");

  // Live: the zoom shortcut changes font-size on this same, still mounted terminal element.
  await terminal.getByRole("textbox").focus();
  await pressShortcut(page, "app.zoom_in");
  await expect.poll(fontSize).toBe("14pt");
  expect(await mounted.evaluate((el) => el.isConnected)).toBe(true);

  await page.getByRole("link", { name: "Settings" }).first().click();
  await page
    .getByRole("tab", { name: "Terminal" })
    .or(page.getByRole("button", { name: "Terminal" }))
    .first()
    .click();
  await page.getByRole("button", { name: "Increase font-size" }).click();
  await page
    .getByRole("radio", { name: "bar", exact: true })
    .or(page.getByRole("button", { name: "bar", exact: true }))
    .first()
    .click();

  await page.getByRole("button", { name: "Close settings" }).first().click();
  const focused = page.locator('[data-focused="true"] [data-terminal]');
  await expect(focused).toContainText("$", { timeout: 20_000 });
  await expect
    .poll(() => focused.evaluate((el) => getComputedStyle(el).getPropertyValue("--term-font-size").trim()))
    .toBe("14.5pt");
  await expect(focused.locator("[data-cursor-shape]")).toHaveAttribute("data-cursor-shape", "bar", { timeout: 10_000 });
});

test("scroll sensitivity changes how far the same wheel input moves an open terminal and is saved", async ({
  page,
}) => {
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  const address = await terminal.getAttribute("data-terminal");
  await terminal.getByRole("textbox").focus();
  await page.keyboard.type("seq 1 500");
  await page.keyboard.press("Enter");
  await expect(terminal.locator(".term-row:not(.term-scrollback-row)").filter({ hasText: /^500\s*$/ })).toHaveCount(1, {
    timeout: 20_000,
  });

  const wheelDistance = async (distance: number): Promise<void> => {
    await leaveEndAsReader(terminal);
    const start = await terminal.evaluate((element) => {
      element.scrollTop = 800;
      return element.scrollTop;
    });
    expect(start).toBe(800);
    await page.mouse.wheel(0, -120);
    await expect.poll(() => terminal.evaluate((element, top) => top - element.scrollTop, start)).toBe(distance);
  };
  const open = async (): Promise<void> => {
    await page.getByRole("link", { name: "Settings" }).first().click();
    await page
      .getByRole("tab", { name: "Terminal", exact: true })
      .or(page.getByRole("button", { name: "Terminal", exact: true }))
      .first()
      .click();
  };
  const control = page.getByRole("textbox", { name: "Scroll sensitivity", exact: true });
  const set = async (value: string): Promise<void> => {
    await open();
    await control.fill(value);
    await control.press("Enter");
    await expect(control).toHaveValue(value);
    await closeSettings(page);
    await expect(terminal).toHaveAttribute("data-terminal", address ?? "");
  };

  await wheelDistance(120);
  await set("0.5");
  await wheelDistance(60);
  await set("2");
  await wheelDistance(240);

  await page.reload();
  await open();
  await expect(control).toHaveValue("2");
  await page.getByRole("button", { name: "Reset mouse-scroll-multiplier", exact: true }).click();
  await expect(control).toHaveValue("1");
  await closeSettings(page);
  await wheelDistance(120);
});
