import type { Locator, Page } from "@playwright/test";
import { expect, openNewTerminal, test } from "./fixtures.ts";
import { KOREAN_RACE_ORDERS, KOREAN_SPACE_RECORDINGS, KOREAN_SPACE_WEBKIT_ORDERS } from "./korean-ime-recorded.ts";
import { replay } from "./korean-ime-replay.ts";

test.use({ serviceWorkers: "block" });

// The shell reads one line and prints its bytes in hex, so a space sent twice, a syllable sent twice or a loose jamo shows.
const READ_LINE = "IFS= read -r l; printf '%s' \"$l\" | od -An -tx1 | tr -d ' \\n'; echo :end\r";

async function openReader(page: Page): Promise<Locator> {
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  await terminal.getByRole("textbox").focus();
  await page.keyboard.type(READ_LINE);
  return terminal;
}

for (const recording of [...KOREAN_SPACE_RECORDINGS, ...KOREAN_SPACE_WEBKIT_ORDERS, ...KOREAN_RACE_ORDERS]) {
  test(`${recording.platform}: ${recording.name} reaches the program as typed (#1508)`, async ({ page }) => {
    const terminal = await openReader(page);
    await replay(terminal.getByRole("textbox"), recording.steps);
    const hex = recording.bytes.replaceAll(" ", "").replace(/0d$/, "");
    await expect(terminal).toContainText(new RegExp(`(^|\\s)${hex}:end`), { timeout: 10_000 });
  });
}
