// A program that draws its screen again at each new size, open in a wide and a narrow window at once: when the narrow one
// is used, the wide one that keeps its focus must draw at that size too, or the redraw writes over its lines (#5562).
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Locator, Page } from "@playwright/test";
import { coreSize } from "./core-size.ts";
import { expect, test } from "./fixtures.ts";
import { seedLayout } from "./layout-doc.ts";
import { hcOn } from "./machine-switch.ts";
import { endOwnTerminals } from "./own-terminals.ts";
import { secondDevice } from "./second-device.ts";

endOwnTerminals();
test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } });

const LINES = 43;
// Only a core that sends the size in order with the output can promise every line: from any other the redraw can arrive
// first, and is then drawn into the old width (#5562). The size-control job runs this; use-pty-size.test.tsx and
// host-size.test.ts hold the rule for the others.
test.skip(process.env["E2E_EXPECT_SIZE_CONTROL"] !== "on", "the core sends sizes beside the output");
test.setTimeout(240_000);

/** The program's lines the page can show, read by wheel from the top of its history to the end of its screen. */
async function linesIn(page: Page, terminal: Locator): Promise<number> {
  const seen = new Set<string>();
  /** Where the view stands, once the row at its top edge is drawn: the page holds the history's rows only near the view. */
  const drawnAt = async (): Promise<{ readonly top: number; readonly end: number }> => {
    const view = await terminal.elementHandle();
    await page.waitForFunction((element) => {
      const edge = (element?.getBoundingClientRect().top ?? 0) + 1;
      return [...(element?.querySelectorAll(".term-row") ?? [])].some((row) => {
        const box = row.getBoundingClientRect();
        // A row's height of room: the text starts below the view's own padding.
        return box.top <= edge + box.height && box.bottom > edge;
      });
    }, view);
    const { text, ...at } = await terminal.evaluate((element) => ({
      text: [...element.querySelectorAll(".term-row")].map((row) => row.textContent).join("\n"),
      top: element.scrollTop,
      end: element.scrollHeight - element.clientHeight,
    }));
    for (const [line] of text.matchAll(/LINE\d\d/g)) seen.add(line);
    return at;
  };
  await terminal.hover();
  // Again until it is there: a size taken after the wheel keeps the rows in view, which are then no longer the first ones.
  await expect
    .poll(async () => {
      await page.mouse.wheel(0, -100_000);
      return terminal.evaluate((element) => element.scrollTop);
    })
    .toBe(0);
  /* oxlint-disable no-await-in-loop -- each step is read once its rows are drawn */
  for (let at = await drawnAt(); at.top < at.end - 1; at = await drawnAt()) {
    const { top } = at;
    await page.mouse.wheel(0, 400);
    await expect.poll(() => terminal.evaluate((element) => element.scrollTop)).toBeGreaterThan(top);
  }
  /* oxlint-enable no-await-in-loop */
  return seen.size;
}

for (const first of ["wide", "narrow"] as const)
  test(`a wide and a narrow window used in turns on one terminal keep every line, and each turn is one new size (${first} opened first)`, async ({
    page,
    browser,
  }, info) => {
    const log = info.outputPath("sizes.txt");
    writeFileSync(log, "");
    const sizes = (): readonly string[] => readFileSync(log, "utf8").split("\n").filter(Boolean);
    const program = ["bun", join(import.meta.dirname, "redraw-on-resize.ts"), String(LINES), log];
    const { address } = JSON.parse(
      hcOn("host", ["run", "--bg", "--name", `two-widths-${first}`, "--", ...program]),
    ) as {
      address: string;
    };
    seedLayout([{ id: "tb-widths", root: [{ pane: "p1", terminal: address }] }]);
    const other = await secondDevice(browser, { width: 520, height: 700 });
    const shown = { wide: page, narrow: other } as const;
    const terminalOn = (name: keyof typeof shown): Locator => shown[name].locator(`[data-terminal="${address}"]`);
    const open = async (name: keyof typeof shown): Promise<void> => {
      await shown[name].goto(name === "wide" ? "/" : `/?t=${encodeURIComponent(`local:${address}`)}`);
      await terminalOn(name).getByRole("textbox").focus();
      await expect(terminalOn(name)).toContainText(`LINE${LINES}`, { timeout: 15_000 });
    };
    const second = first === "wide" ? "narrow" : "wide";
    try {
      await open(first);
      await shown[first].keyboard.press("Space");
      await expect.poll(() => linesIn(shown[first], terminalOn(first))).toBe(LINES);
      const size = { [first]: coreSize(address) };
      await open(second);
      await shown[second].keyboard.press("Space");
      await expect.poll(() => coreSize(address)).not.toBe(size[first]);
      size[second] = coreSize(address);

      /* oxlint-disable no-await-in-loop -- the windows take turns */
      for (let turn = 0; turn < 10; turn += 1) {
        const name = turn % 2 === 0 ? first : second;
        const before = sizes().length;
        await shown[name].keyboard.press("Space");
        await expect.poll(() => coreSize(address)).toBe(size[name]);
        for (const window of ["wide", "narrow"] as const)
          await expect
            .poll(() => linesIn(shown[window], terminalOn(window)), {
              message: `${window}, turn ${turn}`,
              timeout: 15_000,
            })
            .toBe(LINES);
        await expect.poll(() => sizes().slice(before), { message: `turn ${turn}` }).toEqual([size[name]]);
      }
      /* oxlint-enable no-await-in-loop */
    } finally {
      await other.context().close();
    }
  });
