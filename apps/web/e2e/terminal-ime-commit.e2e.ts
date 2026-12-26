import type { Locator, Page } from "@playwright/test";
import { replay } from "./korean-ime-replay.ts";
import { expect, openNewTerminal, test } from "./fixtures.ts";

// A syllable an input method commits reaches the program as it is committed, as Ghostty sends committed text: nothing
// waits for a key after it (#1104).
test.use({ serviceWorkers: "block" });

const HAN = "\u{D55C}";
const READER = "while :; do dd bs=1 count=3 2>/dev/null | od -An -tx1; done";

/**
 * Puts the shell's terminal in raw mode under a reader that prints each three bytes it reads in hex, one row per three:
 * no Enter, so only bytes the terminal sent on their own show, and a syllable sent twice prints a second row. dd reads
 * one byte at a time and ends at the third, so od prints at that end: the uutils od of ubuntu-26.04 keeps what it
 * reads until more comes, where GNU od printed each line as it arrived (#1952). The loop reads the next three bytes.
 */
async function openRawReader(page: Page, terminal: Locator): Promise<void> {
  await terminal.getByRole("textbox").focus();
  await page.keyboard.type(`stty -icanon -echo min 1 time 0; echo RE''ADY; ${READER}\r`);
  await expect(terminal.locator(".term-row").filter({ hasText: /^READY/ })).toHaveCount(1);
}

/**
 * The syllable's row (or the given bytes' row) shows before anything else is typed, so a character held until the next
 * key fails here. Then three plain bytes go after it: once their row shows, every byte sent before them has been read,
 * so the count at that point includes a second copy even if the program printed the two rows separately.
 */
async function readCopies(terminal: Locator, page: Page, hex = "ed 95 9c"): Promise<number> {
  const rows = terminal.locator(".term-row").filter({ hasText: new RegExp(`^\\s*${hex}\\s*$`) });
  await expect(rows.first()).toBeAttached();
  const fence = terminal.locator(".term-row").filter({ hasText: /^\s*7a 7a 7a\s*$/ });
  await Promise.all([expect(fence).toHaveCount(1), page.keyboard.insertText("zzz")]);
  return rows.count();
}

test("a syllable committed with no composition events reaches the program at once (#1104)", async ({ page }) => {
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  await openRawReader(page, terminal);
  // An input method that commits its text as an insertion, with no composition before it.
  await page.keyboard.insertText(HAN);
  expect(await readCopies(terminal, page)).toBe(1);
  await expect(terminal.getByRole("textbox")).toHaveValue("");
});

test("a syllable composed and then committed reaches the program at once (#1104)", async ({ page }) => {
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  await openRawReader(page, terminal);
  const preedit = ["\u{314E}", "\u{D558}", HAN];
  if (page.context().browser()?.browserType().name() === "chromium") {
    const cdp = await page.context().newCDPSession(page);
    for (const text of preedit) {
      // oxlint-disable-next-line no-await-in-loop -- each jamo changes the preedit the one before it left
      await cdp.send("Input.imeSetComposition", { text, selectionStart: 1, selectionEnd: 1 });
    }
    await cdp.send("Input.insertText", { text: HAN });
  } else {
    // Explicit synthetic edits on engines without a native composition driver.
    await replay(terminal.getByRole("textbox"), [
      { kind: "compositionstart" },
      ...preedit.flatMap(
        (data, index) =>
          [
            { kind: "compositionupdate", data },
            { kind: "edit", inputType: "insertCompositionText", data, composing: true, from: 0, to: index ? 1 : 0 },
          ] as const,
      ),
      { kind: "compositionend", data: HAN },
    ]);
  }
  expect(await readCopies(terminal, page)).toBe(1);
});

test("a syllable that reaches the program twice is counted twice (#1952 review)", async ({ page }) => {
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  await openRawReader(page, terminal);
  const [copies] = await Promise.all([readCopies(terminal, page), page.keyboard.insertText(HAN + HAN)]);
  expect(copies).toBe(2);
});

test("a lone jamo committed with no composition and no Korean key reaches the program at once (#1244)", async ({
  page,
}) => {
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  await openRawReader(page, terminal);
  // An input method that inserts a jamo as plain text: no composition, and no key naming it before the edit.
  await page.keyboard.insertText("\u{314B}");
  expect(await readCopies(terminal, page, "e3 85 8b")).toBe(1);
});

test("each lone jamo an input method commits with no Korean key reaches the program, not only the first (#1244)", async ({
  page,
}) => {
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  await openRawReader(page, terminal);
  const read = terminal.locator(".term-row").filter({ hasText: /^\s*e3 85 8b\s*$/ });
  // The first jamo is sent and stays in the field as sent text; the second is inserted after it, still with no key.
  await page.keyboard.insertText("\u{314B}");
  await expect(read).toHaveCount(1);
  await page.keyboard.insertText("\u{314B}");
  await expect(read).toHaveCount(2);
});

for (const [what, text] of [
  ["a word dictated or picked", "word"],
  ["a syllable", HAN],
  ["a lone jamo", "\u{314B}"],
] as const) {
  test(`${what} that no key came with ends a selection, as a typed key does`, async ({ page }) => {
    await page.goto("/");
    const terminal = await openNewTerminal(page);
    await terminal.getByRole("textbox").focus();
    // Nothing the program is sent comes back, so no output ends the selection instead.
    await page.keyboard.type("stty -icanon -echo min 1 time 0; echo RE''ADY; cat >/dev/null\r");
    const ready = terminal.locator(".term-row").filter({ hasText: /^READY/ });
    await expect(ready).toHaveCount(1);
    await ready.dblclick({ position: { x: 10, y: 8 } });
    const selected = terminal.locator(".term-selection-cells > *");
    await expect(selected.first()).toBeAttached();
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Input.insertText", { text });
    await expect(selected).toHaveCount(0);

    // Composed first, as dictation does: the selection stays until the text is committed.
    await ready.dblclick({ position: { x: 10, y: 8 } });
    await expect(selected.first()).toBeAttached();
    await cdp.send("Input.imeSetComposition", { text, selectionStart: text.length, selectionEnd: text.length });
    await expect(terminal.getByRole("textbox")).toHaveValue(new RegExp(`${text}$`));
    await expect(selected.first()).toBeAttached();
    await cdp.send("Input.insertText", { text });
    await expect(selected).toHaveCount(0);
  });
}

// Keys that type nothing: a modifier, a lock and the Hangul/English toggle a Korean keyboard has (Lang1 on Windows and
// macOS layouts). A lone jamo waiting for the key that would make it a syllable's first is still committed text when
// one of these goes down inside its wait (#1913).
const SILENT_KEYS = [
  { key: "Shift", code: "ShiftLeft", windowsVirtualKeyCode: 16, modifiers: 8 },
  { key: "CapsLock", code: "CapsLock", windowsVirtualKeyCode: 20, modifiers: 0 },
  { key: "HangulMode", code: "Lang1", windowsVirtualKeyCode: 21, modifiers: 0 },
  // The same toggle where the browser and input method name no key for it: only its code says what it is.
  { key: "Unidentified", code: "Lang1", windowsVirtualKeyCode: 21, modifiers: 0 },
] as const;

for (const silent of SILENT_KEYS)
  test(`${silent.key} (${silent.code}) pressed while a lone jamo waits for its key does not hold the jamo: it types nothing (#1913)`, async ({
    page,
  }) => {
    await page.goto("/");
    const terminal = await openNewTerminal(page);
    await openRawReader(page, terminal);
    // Both commands are sent before either is awaited, so the key reaches the field in the same task batch as the
    // insertion, well inside the 100 ms the jamo waits.
    if (page.context().browser()?.browserType().name() === "chromium") {
      const cdp = await page.context().newCDPSession(page);
      await Promise.all([
        cdp.send("Input.insertText", { text: "\u{314B}" }),
        cdp.send("Input.dispatchKeyEvent", { type: "rawKeyDown", ...silent }),
      ]);
    } else {
      await replay(terminal.getByRole("textbox"), [
        { kind: "edit", inputType: "insertText", data: "\u{314B}", composing: false, from: 0, to: 0 },
        {
          kind: "keydown",
          key: silent.key,
          code: silent.code,
          keyCode: silent.windowsVirtualKeyCode,
          composing: false,
        },
      ]);
    }
    expect(await readCopies(terminal, page, "e3 85 8b")).toBe(1);
  });

test("a Korean key whose keyup a blur took does not hold the next committed syllable (#1246)", async ({ page }) => {
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  await openRawReader(page, terminal);
  const field = terminal.getByRole("textbox");
  // A phone Korean keyboard's keydown names its jamo; focus leaves before the keyup arrives.
  await field.evaluate((element) => {
    element.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "\u{314E}" }));
    if (element instanceof HTMLElement) element.blur();
  });
  await field.focus();
  await page.keyboard.insertText(HAN);
  expect(await readCopies(terminal, page)).toBe(1);
});
