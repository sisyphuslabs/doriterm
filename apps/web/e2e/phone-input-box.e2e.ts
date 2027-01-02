import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";
import { atRest } from "./at-rest.ts";
import { Touch } from "./touch.ts";
import { commandModifier, pressWithCommand } from "./platform-keys.ts";
import { key, keysBar, openPhoneTerminal, PHONE } from "./phone-key-bar.ts";

test.use({
  serviceWorkers: "block",
  ...PHONE,
  permissions: async ({ browserName }, use) => {
    await use(browserName === "chromium" ? ["clipboard-read", "clipboard-write"] : ["clipboard-read"]);
  },
});

const card = (page: Page) => page.getByRole("group", { name: "Input card", exact: true });
const field = (page: Page) => card(page).getByLabel("Type into the terminal");
const value = (page: Page) => page.locator("[data-terminal]").evaluate((el) => el.textContent ?? "");

async function openInputCard(page: Page): Promise<void> {
  await key(page, "Type in a field").click();
  await atRest(page);
  await expect(field(page)).toBeVisible();
  await expect(field(page)).toBeFocused();
}

/**
 * Puts the keyboard down with its key and waits for the page to come to rest: the keys slide down to dock as it goes
 * (#2875), and a press on them before they stop lands where they were (#3014).
 */
async function hideKeyboard(page: Page): Promise<void> {
  await key(page, "Hide keyboard").click();
  await atRest(page);
}

/** Types a Hangul syllable the way the phone's keyboard composes one: the input method owns it until it commits. */
async function compose(page: Page, syllable: string, commit = true): Promise<void> {
  await page.evaluate(
    ({ text, finish }) => {
      const input = document.querySelector('textarea[aria-label="Type into the terminal"]');
      if (!(input instanceof HTMLTextAreaElement)) throw new Error("the input field is not on the page");
      input.focus();
      input.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true, data: "" }));
      input.dispatchEvent(new CompositionEvent("compositionupdate", { bubbles: true, data: text }));
      const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
      set?.call(input, `${input.value}${text}`);
      input.dispatchEvent(new InputEvent("input", { bubbles: true, isComposing: !finish, data: text }));
      if (finish) input.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: text }));
    },
    { text: syllable, finish: commit },
  );
}

test("the field takes Korean through the input method, and Send writes the line and presses Return", async ({
  page,
}) => {
  const terminal = await openPhoneTerminal(page);
  await openInputCard(page);

  await page.keyboard.type("echo 인사-$((6*7))");
  await expect(field(page)).toHaveValue("echo 인사-$((6*7))");
  await key(page, "Send").click();
  await expect(field(page)).toHaveValue("");
  await expect(terminal).toContainText("인사-42", { timeout: 15_000 });
  await expect(field(page)).toBeFocused();
});

test("a composed syllable reaches the program as one word, and nothing is sent before Send", async ({ page }) => {
  const terminal = await openPhoneTerminal(page);
  await openInputCard(page);
  await page.keyboard.type("echo ");
  await compose(page, "한글");
  await expect(field(page)).toHaveValue("echo 한글");
  // The terminal keeps what it had: the field holds the line, not the shell.
  expect(await value(page)).not.toContain("한글");

  await key(page, "Send").click();
  await expect(terminal).toContainText("한글", { timeout: 15_000 });
  await expect(field(page)).toHaveValue("");
});

// #2766: in the phone's field Enter starts a new line and only Send sends, on the soft keyboard and a
// hardware one alike, so a message can be written over several lines before it goes.
test("Enter starts a new line in the field and sends nothing; Send sends the whole draft", async ({ page }) => {
  const terminal = await openPhoneTerminal(page);
  await openInputCard(page);
  await page.keyboard.type("echo first");
  await page.keyboard.press("Enter");
  await page.keyboard.type("echo second");
  await expect(field(page)).toHaveValue("echo first\necho second");
  expect(await value(page)).not.toContain("first");
  await key(page, "Send").click();
  // The shell is not in bracketed paste mode, so a multi-line draft waits for the person's Paste before it runs
  // (#2773, Option A): the dialog is expected, and Return follows only once they confirm.
  const dialog = page.getByRole("dialog", { name: "Paste 2 lines?" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Paste" }).click();
  await expect(terminal).toContainText("second", { timeout: 15_000 });
  await expect(terminal).toContainText("first");
  await expect(field(page)).toHaveValue("");
  await expect(field(page)).toBeFocused();
});

test("Enter after a composed Hangul syllable keeps the syllable once and sends nothing", async ({ page }) => {
  await openPhoneTerminal(page);
  await openInputCard(page);
  await page.keyboard.type("echo ");
  await compose(page, "한글");
  await page.keyboard.press("Enter");
  await expect(field(page)).toHaveValue("echo 한글\n");
  expect(await value(page)).not.toContain("한글");
});

test("the field lives in the card above the keys bar, and stays when the keyboard closes and reopens", async ({
  page,
}) => {
  const terminal = await openPhoneTerminal(page);
  await expect(card(page)).toHaveCount(0);
  await openInputCard(page);
  await atRest(page);
  const [box, cardBox, bar, term] = await Promise.all([
    field(page).boundingBox(),
    card(page).boundingBox(),
    keysBar(page).boundingBox(),
    terminal.boundingBox(),
  ]);
  // The field sits inside the Input card above the keys bar, and the terminal ends above the card.
  expect(box?.y ?? -1).toBeGreaterThanOrEqual(cardBox?.y ?? 0);
  expect((box?.y ?? 0) + (box?.height ?? Infinity)).toBeLessThanOrEqual((cardBox?.y ?? 0) + (cardBox?.height ?? 0));
  expect((cardBox?.y ?? 0) + (cardBox?.height ?? Infinity)).toBeLessThanOrEqual((bar?.y ?? 0) + 1);
  expect((term?.y ?? 0) + (term?.height ?? 0)).toBeLessThanOrEqual((cardBox?.y ?? 0) + 1);

  // Putting the keyboard down keeps the bar and the open input card (#2499, #2778).
  await hideKeyboard(page);
  await expect(key(page, "Hide keyboard")).toHaveCount(0);
  await expect(keysBar(page)).toBeVisible();
  await expect(field(page)).toBeVisible();
  await key(page, "Show keyboard").click();
  await expect(keysBar(page)).toBeVisible();
  await expect(field(page)).toBeVisible();
  await expect(page.locator("[data-terminal] textarea")).toBeFocused();
  await key(page, "Type in a field").click();
  await atRest(page);
  await expect(card(page)).toHaveCount(0);
});

test("a long line in the field is shown whole, and the keys stay reachable under it", async ({ page }) => {
  const terminal = await openPhoneTerminal(page);
  await openInputCard(page);
  const line = "echo the quick brown fox jumps over the lazy dog 한글 $((6*7))";
  await page.keyboard.type(line);
  // The field fills the row between Add and the mic and Send. Allow three 44 px controls, 8 px between
  // mic and Send, and 6 px on either edge of the card. The text must still wrap without clipping.
  const cardWidth = (await card(page).boundingBox())?.width ?? Infinity;
  const shown = await field(page).evaluate((el) => ({
    width: el.getBoundingClientRect().width,
    hidden: el.scrollWidth - el.clientWidth,
    clipped: el.scrollHeight - el.clientHeight,
  }));
  expect(shown.width).toBeGreaterThanOrEqual(cardWidth - 3 * 44 - 8 - 2 * 6);
  expect(shown.hidden).toBeLessThanOrEqual(1);
  expect(shown.clipped).toBeLessThanOrEqual(1);
  // The strip keeps its keys reachable under the card beside the two pinned buttons.
  const keysInView = await keysBar(page)
    .locator('[data-slot="terminal-keys-scroll"]')
    .evaluate((el) => {
      const edge = el.getBoundingClientRect();
      return [...el.querySelectorAll("button")].filter((button) => {
        const rect = button.getBoundingClientRect();
        return rect.left >= edge.left - 1 && rect.right <= edge.right + 1 && rect.width > 0;
      }).length;
    });
  expect(keysInView).toBeGreaterThanOrEqual(4);
  await expect(keysBar(page).getByRole("group", { name: "Actions", exact: true }).getByRole("button")).toHaveCount(2);
  // The terminal ends above the grown input card, and the card ends above the key row.
  const [cardBox, bar, term] = await Promise.all([
    card(page).boundingBox(),
    keysBar(page).boundingBox(),
    terminal.boundingBox(),
  ]);
  expect((cardBox?.y ?? 0) + (cardBox?.height ?? Infinity)).toBeLessThanOrEqual((bar?.y ?? 0) + 1);
  expect((term?.y ?? 0) + (term?.height ?? 0)).toBeLessThanOrEqual((cardBox?.y ?? 0) + 1);
  await key(page, "Send").click();
  await expect(terminal).toContainText("한글 42", { timeout: 15_000 });
});

test("an idle, empty field keeps the pill's 44 pt height, and grows only while in use", async ({ page }) => {
  const terminal = await openPhoneTerminal(page);
  await openInputCard(page);
  await terminal.click();
  await expect(field(page)).toBeVisible();
  await expect.poll(async () => (await field(page).boundingBox())?.height).toBe(44);
  await field(page).click();
  await page.keyboard.type("echo one two three four five six seven eight nine ten eleven twelve");
  await expect.poll(async () => (await field(page).boundingBox())?.height ?? 0).toBeGreaterThan(44);
});

test("a press held in the terminal while typing gives the keyboard back as it lifts, field and all (#2035)", async ({
  page,
}) => {
  const terminal = await openPhoneTerminal(page);
  await openInputCard(page);
  await hideKeyboard(page);
  await key(page, "Show keyboard").click();
  await expect(page.locator("[data-terminal] textarea")).toBeFocused();
  await expect(field(page)).toBeVisible();
  // Read where the terminal is once the keys have ridden up over its bottom edge (#2875).
  await atRest(page);
  const box = await terminal.boundingBox();
  if (box === null) throw new Error("the terminal is not laid out");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  // The press lets the terminal's field go, as one that may select text does, and its lift takes the field back. Held
  // past two frames, as a slow press or a busy page holds it, it is still the same gesture: no dismissal.
  await page.mouse.down();
  await page.evaluate(
    () => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
  );
  await page.mouse.up();
  await expect(page.locator("[data-terminal] textarea")).toBeFocused();
  await expect(key(page, "Hide keyboard")).toBeVisible();
  await expect(field(page)).toBeVisible();
});

test("another pointer lifting during a held press in the terminal leaves that press to give the keyboard back (#2093)", async ({
  page,
}) => {
  const terminal = await openPhoneTerminal(page);
  await openInputCard(page);
  await hideKeyboard(page);
  await key(page, "Show keyboard").click();
  await expect(page.locator("[data-terminal] textarea")).toBeFocused();
  await expect(field(page)).toBeVisible();
  // Read where the terminal is once the keys have ridden up over its bottom edge (#2875).
  await atRest(page);
  const box = await terminal.boundingBox();
  if (box === null) throw new Error("the terminal is not laid out");
  const frames = (): Promise<void> =>
    page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await frames();
  // A finger swipes across the terminal while the button is still held, and lifts first: its lift is not the press's.
  const finger = await Touch.on(page);
  const from = { x: box.x + 40, y: box.y + 40 };
  const to = { x: box.x + 40, y: box.y + 140 };
  await finger.down(from);
  await finger.drag(from, to);
  await finger.up(to);
  await frames();
  await page.mouse.up();
  await expect(page.locator("[data-terminal] textarea")).toBeFocused();
  await expect(key(page, "Hide keyboard")).toBeVisible();
  await expect(field(page)).toBeVisible();
});

test("what is typed in the field is still there after the keyboard closes and opens again", async ({ page }) => {
  await openPhoneTerminal(page);
  await openInputCard(page);
  await page.keyboard.type("git commit -m 초안");
  // The card stays on screen with the keyboard down (#2499), holding what was typed.
  await hideKeyboard(page);
  await expect(key(page, "Hide keyboard")).toHaveCount(0);
  await expect(field(page)).toHaveValue("git commit -m 초안");
  await key(page, "Show keyboard").click();
  await expect(field(page)).toHaveValue("git commit -m 초안");
});

test("Send tapped while a syllable is still composing sends the line once and leaves the field empty", async ({
  page,
}) => {
  const terminal = await openPhoneTerminal(page);
  await openInputCard(page);
  await page.keyboard.type("echo once-");
  const cdp =
    page.context().browser()?.browserType().name() === "chromium" ? await page.context().newCDPSession(page) : null;
  if (!cdp) await compose(page, "한", false);
  await cdp?.send("Input.imeSetComposition", { text: "한", selectionStart: 1, selectionEnd: 1 });
  await expect(field(page)).toHaveValue("echo once-한");
  await key(page, "Send").click();
  await cdp?.detach();
  await expect(terminal).toContainText("once-한", { timeout: 15_000 });
  await expect(field(page)).toHaveValue("");
  expect(await value(page)).not.toContain("once-한한");
});

test("a line pasted into the fixed field waits for Send; Enter only adds a line", async ({ page }) => {
  const terminal = await openPhoneTerminal(page);
  await page.evaluate(() => navigator.clipboard.writeText("echo pasted-$((6*7))"));
  await openInputCard(page);
  if (page.context().browser()?.browserType().name() === "webkit") await page.keyboard.press("Control+v");
  else await pressWithCommand(page, `${await commandModifier(page)}+v`, "paste");
  await expect(field(page)).toHaveValue("echo pasted-$((6*7))");
  expect(await value(page)).not.toContain("pasted-42");
  await page.keyboard.press("Enter");
  await expect(field(page)).toHaveValue("echo pasted-$((6*7))\n");
  expect(await value(page)).not.toContain("pasted-42");
  await key(page, "Send").click();
  await expect(terminal).toContainText("pasted-42", { timeout: 15_000 });
  await expect(field(page)).toHaveValue("");
  await expect(field(page)).toBeFocused();
  await expect(keysBar(page)).toBeVisible();
});
