import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";
import { endOwnTerminals } from "./own-terminals.ts";
import { key, openPhoneTerminal, PHONE } from "./phone-key-bar.ts";
import { stubSpeech } from "./speech-stub.ts";

// #2638: on an iPhone, Cancel on a dictation focused the mic a frame later, where no keyboard rises and none can be
// raised outside the tap, so typing into the terminal stopped. The keyboard here is the fake one, which rises for a
// focused text field as a phone's does.

test.use({ serviceWorkers: "block" });

const mic = (page: Page) => page.getByRole("button", { name: /^Dictate into / });
const strip = (page: Page) => page.locator("[data-voice-strip]");
const field = (terminal: Locator) => terminal.getByRole("textbox");

/** The mic, Allow (the page's first dictation), and Cancel once it listens: nothing is typed. */
async function cancelDictation(page: Page): Promise<void> {
  await mic(page).click();
  await page.getByRole("button", { name: "Allow" }).click();
  await expect(strip(page)).toHaveAttribute("data-voice-strip", "listening");
  await page.getByRole("button", { name: "Cancel dictation" }).click();
  await expect(strip(page)).toHaveCount(0);
}

test.describe("a touch phone", () => {
  test.use(PHONE);

  endOwnTerminals();

  test("Cancel on a dictation begun over the keyboard brings it back, and typing reaches the terminal", async ({
    page,
  }) => {
    await stubSpeech(page);
    const terminal = await openPhoneTerminal(page);
    await cancelDictation(page);
    await expect(field(terminal)).toBeFocused();
    await expect(key(page, "Hide keyboard")).toBeVisible();
    await page.keyboard.type("echo back-$((6*7))\r");
    await expect(terminal).toContainText("back-42");
  });

  test("Cancel on a dictation begun with the keyboard down leaves it down", async ({ page }) => {
    await stubSpeech(page);
    const terminal = await openPhoneTerminal(page);
    await key(page, "Hide keyboard").click();
    await expect(key(page, "Show keyboard")).toBeVisible();
    await cancelDictation(page);
    await expect(field(terminal)).not.toBeFocused();
    await expect(key(page, "Show keyboard")).toBeVisible();
  });
});
