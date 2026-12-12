// The input card's toggle is pinned in the key bar's Actions, before the mic, whatever row the person saved: a fresh
// bar and a customised one (Q's own, which once carried the retired opt-in "compose" key) each draw exactly one, and it
// opens the card. #3293 made it a key added in Settings, so a saved bar without it lost the card.
import { expect, test } from "./fixtures.ts";
import { keysBar, openPhoneTerminal, PHONE, seedKeyBar } from "./phone-key-bar.ts";

test.use({ serviceWorkers: "block", ...PHONE });

const actionNames = (page: Parameters<typeof keysBar>[0]) =>
  keysBar(page)
    .getByRole("group", { name: "Actions", exact: true })
    .getByRole("button")
    .evaluateAll((buttons) => buttons.map((button) => button.getAttribute("aria-label") ?? ""));

async function expectOneToggleThatOpensTheCard(page: Parameters<typeof keysBar>[0]): Promise<void> {
  const toggles = keysBar(page).getByRole("button", { name: "Type in a field", exact: true });
  await expect(toggles).toHaveCount(1);
  expect(await actionNames(page)).toEqual([
    "Type in a field",
    expect.stringMatching(/^Dictat(e into |ion unavailable)/),
    "Hide keyboard",
  ]);
  await toggles.click();
  await expect(toggles).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("group", { name: "Input card", exact: true })).toBeVisible();
}

test("a fresh bar at 390 pins the input card's toggle before the mic, and it opens the card", async ({ page }) => {
  await openPhoneTerminal(page, 390);
  await expectOneToggleThatOpensTheCard(page);
});

test("a customised bar that saved the retired compose key loads without it and still draws one toggle", async ({
  page,
}) => {
  await seedKeyBar(page, ["ctrl", "cmd", "shift", "tab", "alt", "esc", "compose"]);
  await openPhoneTerminal(page, 390);
  await expectOneToggleThatOpensTheCard(page);
});
