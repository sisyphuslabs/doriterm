import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Locator, Page } from "@playwright/test";
import { expect, openNewTerminal, test } from "./fixtures.ts";
import { pressShortcut } from "./platform-keys.ts";
import { graphics, png, RED } from "./terminal-images.ts";

// The service worker reloads the page once it takes control; only pwa.e2e.ts tests it.
test.use({ serviceWorkers: "block" });

const findBar = (page: Page) => page.getByRole("search");
const field = (page: Page) => page.getByRole("searchbox", { name: "Find in terminal" });

test("the find chord finds a line only in the scrollback, steps, and Escape gives the program its keys back", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  // One marked line, then enough output to push it far up into the scrollback.
  // Keep "400" out of the predicted and echoed command so only the last output row can satisfy the wait.
  await page.keyboard.type("printf 'needle-%s\\n' 7 8; seq 1 $((399+1))");
  await page.keyboard.press("Enter");
  await expect(terminal).toContainText("400");
  const atBottom = await terminal.evaluate(
    (element) => element.scrollHeight - element.clientHeight - element.scrollTop,
  );
  expect(atBottom).toBeLessThan(5);

  await pressShortcut(page, "terminal.search");
  await expect(field(page)).toBeFocused();
  await page.keyboard.type("needle-");
  // The typed command line holds the query too: the matches are that line and the two printed lines, and a new
  // query starts on the last one at or above the view's bottom.
  const status = findBar(page).getByRole("status");
  await expect(status).toHaveText("3 of 3");
  // Enter wraps from the last match to the first, Shift+Enter back.
  await page.keyboard.press("Enter");
  await expect(status).toHaveText("1 of 3");
  await page.keyboard.press("Shift+Enter");
  await expect(status).toHaveText("3 of 3");
  await page.keyboard.press("Shift+Enter");
  await expect(status).toHaveText("2 of 3");
  await page.keyboard.type("7");
  await expect(status).toHaveText("1 of 1");

  // The current match is the printed line, scrolled into view from far up the scrollback.
  const current = page.locator('[data-find-match="current"]');
  await expect(current).toBeVisible();
  const away = await terminal.evaluate((element) => element.scrollHeight - element.clientHeight - element.scrollTop);
  expect(away).toBeGreaterThan(100);
  const box = await terminal.boundingBox();
  const mark = await current.boundingBox();
  expect(box !== null && mark !== null && mark.y >= box.y && mark.y + mark.height <= box.y + box.height).toBe(true);

  await page.keyboard.press("Escape");
  await expect(findBar(page)).toHaveCount(0);
  await expect(page.locator("[data-find-match]")).toHaveCount(0);
  await page.keyboard.type("echo $((40 + 2))-done");
  await page.keyboard.press("Enter");
  await expect(terminal).toContainText("42-done");

  // Reopened, the terminal's query is back and selected, so typing replaces it.
  await pressShortcut(page, "terminal.search");
  await expect(field(page)).toHaveValue("needle-7");
  const selected = await field(page).evaluate((input) =>
    input instanceof HTMLInputElement ? [input.selectionStart, input.selectionEnd] : null,
  );
  expect(selected).toEqual([0, "needle-7".length]);

  // Asked for again from the field itself, with the caret at the end, the query is selected again.
  await page.keyboard.press("End");
  await pressShortcut(page, "terminal.search");
  await expect
    .poll(() =>
      field(page).evaluate((input) =>
        input instanceof HTMLInputElement ? [input.selectionStart, input.selectionEnd] : null,
      ),
    )
    .toEqual([0, "needle-7".length]);
});

/** Where the current match's mark is drawn, and where the cells it names actually are, in the terminal's rows. */
function markAndText(terminal: Locator, text: string) {
  return terminal.evaluate((root, needle) => {
    const mark = root.parentElement?.querySelector<HTMLElement>('[data-find-match="current"]');
    const row = [...root.querySelectorAll<HTMLElement>(".term-row")].find((each) => each.textContent?.includes(needle));
    const cell = parseFloat(getComputedStyle(root).getPropertyValue("--term-cell-width"));
    if (mark === undefined || mark === null || row === undefined || !(cell > 0)) return null;
    const at = row.getBoundingClientRect();
    const drawn = mark.getBoundingClientRect();
    const column = (row.textContent ?? "").indexOf(needle);
    return {
      mark: { left: Math.round(drawn.left), top: Math.round(drawn.top) },
      text: { left: Math.round(at.left + column * cell), top: Math.round(at.top) },
    };
  }, text);
}

test("a resize that reflows the scrollback with no new output moves the marks with the text (#1207)", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  // A long line with the needle near its end; `sleep` then holds the shell, so nothing is printed back on resize.
  await page.keyboard.type("printf '%080d%s-%s\\n' 0 needle r; sleep 600");
  await page.keyboard.press("Enter");
  await expect(terminal).toContainText("needle-r", { timeout: 30_000 });
  await pressShortcut(page, "terminal.search");
  await page.keyboard.type("needle-r");
  await expect(findBar(page).getByRole("status")).toHaveText("1 of 1");
  await expect
    .poll(async () => (await markAndText(terminal, "needle-r"))?.mark)
    .toEqual((await markAndText(terminal, "needle-r"))?.text);

  // Narrower than the line, yet wide enough to keep the desktop layout (the phone layout starts below 768 px): the core
  // reflows the line, and the needle moves to the next row, nearer the left edge.
  const before = await markAndText(terminal, "needle-r");
  await page.setViewportSize({ width: 860, height: 900 });
  await expect.poll(async () => (await markAndText(terminal, "needle-r"))?.text).not.toEqual(before?.text);
  await expect
    .poll(async () => {
      const now = await markAndText(terminal, "needle-r");
      return now === null ? null : now.mark.left === now.text.left && now.mark.top === now.text.top;
    })
    .toBe(true);
});

for (const mode of ["default", "bitmap fallback"] as const) {
  test(`text written after a Kitty PNG decodes is found once it reaches the terminal (#1207, ${mode})`, async ({
    page,
  }) => {
    test.setTimeout(120_000);
    // The plain RGB fixture takes WebCodecs when available. Hold the real decoder before it can flush queued text.
    await page.addInitScript((bitmapOnly) => {
      const { promise: gate, resolve: release } = Promise.withResolvers<void>();
      Reflect.set(window, "__releaseDecode", release);
      if (bitmapOnly) Reflect.deleteProperty(window, "ImageDecoder");
      if (typeof ImageDecoder !== "undefined") {
        const decode = ImageDecoder.prototype.decode;
        ImageDecoder.prototype.decode = async function (...args) {
          Reflect.set(window, "__decodeStarted", "webcodecs");
          await gate;
          return decode.apply(this, args);
        };
      }
      const bitmap = window.createImageBitmap.bind(window);
      Reflect.set(window, "createImageBitmap", async (...args: Parameters<typeof createImageBitmap>) => {
        if (args[0] instanceof Blob && args[0].type === "image/png") {
          Reflect.set(window, "__decodeStarted", "bitmap");
          await gate;
        }
        return bitmap(...args);
      });
    }, mode === "bitmap fallback");
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
    const terminal = await openNewTerminal(page);
    const dir = mkdtempSync(join(tmpdir(), "dh-find-"));
    const out = join(dir, "out");
    const go = join(dir, "go");
    writeFileSync(out, `${graphics("a=T,f=100", png(RED).toString("base64"))}needle-k\n`, "latin1");
    // The shell waits for the spec before printing, so the find bar is open with its query when the output comes.
    await page.keyboard.type(`until [ -e ${go} ]; do sleep 0.1; done; cat ${out}; sleep 600`);
    await page.keyboard.press("Enter");
    await pressShortcut(page, "terminal.search");
    await page.keyboard.type("needle-k");
    const status = findBar(page).getByRole("status");
    await expect(status).toHaveText("No matches");

    writeFileSync(go, "");
    const expected =
      mode === "bitmap fallback"
        ? "bitmap"
        : await page.evaluate(() => (typeof ImageDecoder === "undefined" ? "bitmap" : "webcodecs"));
    await expect
      .poll(() => page.evaluate(() => Reflect.get(window, "__decodeStarted")), { timeout: 30_000 })
      .toBe(expected);
    // Two painted frames with the text still held behind the image: the find bar has redrawn since the output came.
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(null)))),
    );
    await expect(terminal).not.toContainText("needle-k");
    await expect(status).toHaveText("No matches");
    await page.evaluate(() => (Reflect.get(window, "__releaseDecode") as () => void)());
    await expect(terminal).toContainText("needle-k");
    await expect(status).toHaveText("1 of 1");
  });
}

test("the palette's Find in terminal opens the bar over the terminal in view", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await openNewTerminal(page);
  await pressShortcut(page, "app.palette");
  await page.keyboard.type("Find in terminal");
  await page.keyboard.press("Enter");
  await expect(field(page)).toBeFocused();
});

for (const [shell, width, height] of [
  ["desktop", 1440, 900],
  ["phone", 390, 844],
] as const) {
  for (const [glyph, query] of [
    ["CJK", "\u754c"],
    ["emoji", "\u{1f680}"],
  ] as const) {
    test(`${shell}: find marks cover both cells of a ${glyph} glyph`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height });
      await page.goto("/");
      if (shell === "phone") {
        await expect(page.getByRole("heading", { name: "Agents" })).toBeVisible();
        await page.getByRole("banner").getByRole("button", { name: "New tab" }).click();
      }
      const terminal = shell === "phone" ? page.locator("[data-terminal]") : await openNewTerminal(page);
      await expect(terminal).toContainText("$");
      // Octal escapes leave only the printed match; blank rows keep it below the phone's find bar.
      await page.keyboard.type("printf '\\n\\n\\347\\225\\214\\360\\237\\232\\200\\n'");
      await page.keyboard.press("Enter");
      await expect(terminal).toContainText("\u754c\u{1f680}");
      await pressShortcut(page, "terminal.search");
      await expect(field(page)).toBeFocused();
      const cell = await terminal.evaluate((element) =>
        parseFloat(getComputedStyle(element).getPropertyValue("--term-cell-width")),
      );
      const current = page.locator('[data-find-match="current"]');

      await field(page).fill(query);
      await expect(findBar(page).getByRole("status")).toHaveText("1 of 1");
      await expect(current).toBeVisible();
      await expect
        .poll(() => current.evaluate((element) => element.getBoundingClientRect().width))
        .toBeCloseTo(cell * 2, 1);
      const barBottom = await findBar(page).evaluate((element) => element.getBoundingClientRect().bottom);
      expect(await current.evaluate((element) => element.getBoundingClientRect().top)).toBeGreaterThanOrEqual(
        barBottom,
      );
      await page.screenshot({ path: testInfo.outputPath(`wide-${query.codePointAt(0)}.png`) });
    });
  }
}
