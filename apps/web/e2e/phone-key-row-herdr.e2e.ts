import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";
import { atRest } from "./at-rest.ts";
import {
  CARD_ROW,
  expectTouchTargets,
  key,
  keysBar,
  openPhoneTerminal,
  PHONE,
  seedKeyBar,
  showKeyboard,
} from "./phone-key-bar.ts";
import { stubSpeech } from "./speech-stub.ts";

// The input card's toggle is a key a person places (#3292): these specs open the card, so their bar carries it.
test.beforeEach(async ({ page }) => seedKeyBar(page, CARD_ROW));

test.use({ serviceWorkers: "block", ...PHONE });

/** The phone's one key bar: the scrolling strip of keys, then the pinned pair at the right end. */
const keysPill = (page: Page) => keysBar(page).getByRole("group", { name: "Keys", exact: true });
const actionsPill = (page: Page) => keysBar(page).getByRole("group", { name: "Actions", exact: true });
const card = (page: Page) => page.getByRole("group", { name: "Input card", exact: true });
const field = (page: Page) => page.getByLabel("Type into the terminal");
const pages = (page: Page) => keysPill(page).locator('[data-slot="terminal-keys-scroll"]');
const mic = (scope: Locator) => scope.getByRole("button", { name: /^Dictat/ });

async function box(locator: Locator) {
  const found = await locator.boundingBox();
  if (found === null) throw new Error("not laid out");
  return found;
}

for (const colorScheme of ["light", "dark"] as const) {
  test(`at 390 in ${colorScheme}: one bar, the strip then the pinned pair`, async ({ page }, testInfo) => {
    await page.emulateMedia({ colorScheme });
    await openPhoneTerminal(page, 390);
    await page.screenshot({ path: testInfo.outputPath("row.png") });

    await atRest(page);
    const [keys, actions] = [await box(keysPill(page)), await box(actionsPill(page))];
    // One row: the strip and the pinned pair share a top and a height, the strip first, the pair at the right edge.
    expect(Math.abs(keys.y - actions.y)).toBeLessThanOrEqual(1);
    expect(Math.abs(keys.height - actions.height)).toBeLessThanOrEqual(1);
    expect(keys.height).toBeGreaterThanOrEqual(44);
    expect(keys.x + keys.width).toBeLessThan(actions.x);
    expect(actions.x + actions.width).toBeLessThanOrEqual(390);

    const names = await actionsPill(page)
      .getByRole("button")
      .evaluateAll((buttons) => buttons.map((button) => button.getAttribute("aria-label")));
    expect(names).toEqual([expect.stringMatching(/^Dictate into /), "Hide keyboard"]);
    await expectTouchTargets(keysBar(page));

    // The field is not part of the row: it waits for the card toggle.
    await expect(field(page)).toHaveCount(0);
    await expect(card(page)).toHaveCount(0);
  });
}

test("the strip scrolls by any distance, not by pages, and draws no dots", async ({ page }) => {
  await openPhoneTerminal(page, 390);
  const scroller = pages(page);
  await expect(keysPill(page).locator('[data-slot="page-dot"], [data-slot="key-page"]')).toHaveCount(0);
  // Nothing snaps the strip to a page: a scroll of 60 px stays at 60 px.
  await scroller.evaluate((el) => el.scrollTo({ left: 60 }));
  await expect.poll(() => scroller.evaluate((el) => Math.round(el.scrollLeft))).toBe(60);
  await atRest(page);
  expect(await scroller.evaluate((el) => Math.round(el.scrollLeft))).toBe(60);
});

test("the card toggle opens the input card above the row, and Send keeps the #2767 rule", async ({
  page,
}, testInfo) => {
  const terminal = await openPhoneTerminal(page, 390);
  const toggle = keysPill(page).getByRole("button", { name: "Type in a field", exact: true });
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expect(card(page)).toBeVisible();
  await expect(field(page)).toBeFocused();
  expect((await box(card(page))).y + (await box(card(page))).height).toBeLessThanOrEqual((await box(keysPill(page))).y);

  await field(page).fill("echo card-");
  await page.keyboard.press("Enter");
  await field(page).pressSequentially("$((6*7))");
  // Enter only adds a line; nothing reaches the program before Send.
  await expect(field(page)).toHaveValue("echo card-\n$((6*7))");
  await page.screenshot({ path: testInfo.outputPath("card.png") });
  await card(page).getByRole("button", { name: "Send", exact: true }).click();
  await expect(field(page)).toHaveValue("");

  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await expect(card(page)).toHaveCount(0);
  await expect(terminal).toContainText("card-");
});

// iOS raises the soft keyboard only for a focus made while the tap is being handled, so the card's field must take the
// focus inside the toggle's own click, not in a render after it (Q, 2026-11-26: "the keyboard does not come up").
test("the card toggle focuses the field inside the tap itself, so a phone raises its keyboard at once", async ({
  page,
}) => {
  await openPhoneTerminal(page, 390);
  const focusedInTap = await page.evaluate(() => {
    const toggle = document.querySelector<HTMLButtonElement>('[aria-label="Type in a field"]');
    if (toggle === null) throw new Error("no card toggle");
    toggle.click();
    return document.activeElement?.getAttribute("aria-label") ?? null;
  });
  expect(focusedInTap).toBe("Type into the terminal");
});

// The slim card: the mic and Send sit inline at the end of the field's line, Send always pressable.
test("the open card holds the mic just before Enter, and Enter with an empty field presses Return", async ({
  page,
}) => {
  const terminal = await openPhoneTerminal(page, 390);
  const header = page.locator("header[data-titlebar]");
  // With the bar on screen its end holds the mic (mockup P8), and the header none.
  await expect(mic(actionsPill(page))).toHaveCount(1);
  await expect(mic(header)).toHaveCount(0);
  await page.keyboard.type("echo empty-$((3*3))");

  await keysPill(page).getByRole("button", { name: "Type in a field", exact: true }).click();
  // One mic on the screen: the card's, in the place the Herdr app draws it.
  await expect(mic(actionsPill(page))).toHaveCount(0);
  await expect(mic(header)).toHaveCount(0);
  await expect(mic(card(page))).toHaveCount(1);
  const enter = card(page).getByRole("button", { name: "Send", exact: true });
  await expect(enter).toBeEnabled();
  // The card moves in on the motion tokens (#2875, #2917): its boxes are read once it has settled, not one per frame.
  await atRest(page);
  const [voice, send, input] = [await box(mic(card(page))), await box(enter), await box(field(page))];
  // On the field's own line, after it: the mic, then Send, both on that line, Send at the card's end.
  expect(Math.abs(voice.y + voice.height / 2 - (send.y + send.height / 2))).toBeLessThanOrEqual(1);
  expect(Math.abs(input.y + input.height - (send.y + send.height))).toBeLessThanOrEqual(1);
  expect(input.x + input.width).toBeLessThanOrEqual(voice.x + 1);
  expect(voice.x + voice.width).toBeLessThanOrEqual(send.x);
  const cardBox = await box(card(page));
  expect(cardBox.x + cardBox.width - (send.x + send.width)).toBeLessThanOrEqual(12);

  await enter.click();
  await expect(terminal).toContainText("empty-9");
  await keysPill(page).getByRole("button", { name: "Type in a field", exact: true }).click();
  await expect(mic(actionsPill(page))).toHaveCount(1);
});

// Review of #2855: a line of spaces is a line (a pager pages on a space); only an empty field presses Return alone.
test("a line of only spaces reaches the program as written", async ({ page }) => {
  const terminal = await openPhoneTerminal(page, 390);
  await page.keyboard.type('IFS= read -r v; echo "len-${#v}"');
  await page.keyboard.press("Enter");
  await keysPill(page).getByRole("button", { name: "Type in a field", exact: true }).click();
  await field(page).fill("   ");
  await card(page).getByRole("button", { name: "Send", exact: true }).click();
  await expect(terminal).toContainText("len-3");
});

// Review of #2855: dictation takes the card's place, so the header has the mic again; Cancel gives the focus back to the
// mic that is on screen after it, the card's once the card returns, never to the page.
test("dictation from the card's mic keeps one mic in reach, and Cancel returns the focus to the card's mic", async ({
  page,
}) => {
  await stubSpeech(page);
  await openPhoneTerminal(page, 390);
  const header = page.locator("header[data-titlebar]");
  await keysPill(page).getByRole("button", { name: "Type in a field", exact: true }).click();
  await mic(card(page)).click();
  await page.getByRole("button", { name: "Allow" }).click();
  const cancel = page.getByRole("button", { name: "Cancel dictation" });
  await expect(cancel).toBeVisible();
  await expect(card(page)).toHaveCount(0);
  await expect(mic(header)).toHaveCount(1);

  await cancel.click();
  await expect(card(page)).toBeVisible();
  await expect(mic(header)).toHaveCount(0);
  await expect(mic(card(page))).toBeFocused();
});

test("Return in the key strip is a terminal key: it reaches the program", async ({ page }) => {
  const terminal = await openPhoneTerminal(page, 390);
  await page.keyboard.type("echo row-$((5*5))");
  await keysPill(page).getByRole("button", { name: "Return", exact: true }).click();
  await expect(terminal).toContainText("row-25");
});

test("the arrow key opens the 3x3 pad in a bubble over itself", async ({ page }, testInfo) => {
  const terminal = await openPhoneTerminal(page, 390);
  const toggle = keysPill(page).getByRole("button", { name: "Arrow keys", exact: true });
  await toggle.scrollIntoViewIfNeeded();
  await toggle.click();
  const pad = page.getByRole("group", { name: "Arrow keys", exact: true });
  await expect(pad).toBeVisible();
  const names = await pad
    .getByRole("button")
    .evaluateAll((buttons) => buttons.map((button) => button.getAttribute("aria-label")));
  expect(names).toEqual(["Delete", "Up arrow", "Clear screen", "Left arrow", "Enter", "Right arrow", "Down arrow"]);
  const [bubble, anchor] = [await box(pad), await box(toggle)];
  expect(bubble.y + bubble.height).toBeLessThanOrEqual(anchor.y);
  const centre = anchor.x + anchor.width / 2;
  expect(centre).toBeGreaterThanOrEqual(bubble.x);
  expect(centre).toBeLessThanOrEqual(bubble.x + bubble.width);
  await expectTouchTargets(pad);
  await page.screenshot({ path: testInfo.outputPath("pad.png") });

  await page.keyboard.type("cat -v\r");
  await pad.getByRole("button", { name: "Left arrow", exact: true }).click();
  await page.keyboard.type("q\r");
  await expect(terminal).toContainText(/\^\[\[Dq/, { timeout: 15_000 });
});

test("with the soft keyboard down the row stays, so esc and Return need no keyboard", async ({ page }) => {
  await openPhoneTerminal(page, 390);
  await key(page, "Hide keyboard").click();
  await showKeyboard(page, 0);
  await expect(actionsPill(page).getByRole("button", { name: "Show keyboard", exact: true })).toBeVisible();
  await expect(keysPill(page).getByRole("button", { name: "Escape", exact: true })).toBeVisible();
  const ret = keysPill(page).getByRole("button", { name: "Return", exact: true });
  await ret.scrollIntoViewIfNeeded();
  await expect(ret).toBeVisible();
});
