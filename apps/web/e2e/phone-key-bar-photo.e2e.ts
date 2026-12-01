// The phone's key bar as Q's photo draws it (P3/P4, #3292): esc ctrl tab ^C ^D and the arrow pad in view at 390,
// then the mic and the keyboard pinned at the end. The input card's toggle is a key a person adds in Settings.
import { expect, test } from "./fixtures.ts";
import { keysBar, openPhoneTerminal, PHONE } from "./phone-key-bar.ts";
import { openSettingsSection } from "./settings-sections.ts";

test.use({ serviceWorkers: "block", ...PHONE });

const names = (page: Parameters<typeof keysBar>[0], group: string) =>
  keysBar(page)
    .getByRole("group", { name: group, exact: true })
    .getByRole("button")
    .evaluateAll((buttons) => buttons.map((button) => button.getAttribute("aria-label") ?? ""));

test("a fresh bar at 390 shows the photo's keys whole, the arrow pad among them, and ends with the mic and the keyboard", async ({
  page,
}) => {
  await openPhoneTerminal(page, 390);
  const whole = await keysBar(page)
    .locator('[data-slot="terminal-keys-scroll"]')
    .evaluate((strip) => {
      const edge = strip.getBoundingClientRect();
      return [...strip.querySelectorAll("button")]
        .filter((button) => {
          const box = button.getBoundingClientRect();
          return box.left >= edge.left - 1 && box.right <= edge.right + 1;
        })
        .map((button) => button.getAttribute("aria-label") ?? "");
    });
  expect(whole.slice(0, 6)).toEqual(["Escape", "Control", "Tab", "Control C", "Control D", "Arrow keys"]);
  expect(await names(page, "Actions")).toEqual([expect.stringMatching(/^Dictate into /), "Hide keyboard"]);
  expect(await names(page, "Keys")).not.toContain("Type in a field");
});

test("Type in a field is a key Settings adds, and the bar then draws it and opens the card", async ({ page }) => {
  await page.goto("/settings");
  await openSettingsSection(page, "Key bar");
  await page
    .getByRole("region", { name: "Add keys" })
    .getByRole("button", { name: "Add Type in a field", exact: true })
    .click();
  await expect(page.locator('[data-edit-key="compose"]')).toHaveCount(1);
  await openPhoneTerminal(page, 390);
  const toggle = keysBar(page).getByRole("button", { name: "Type in a field", exact: true });
  await toggle.scrollIntoViewIfNeeded();
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("group", { name: "Input card", exact: true })).toBeVisible();
  expect(await names(page, "Actions")).not.toContain("Type in a field");
});
