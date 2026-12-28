import { existsSync, readFileSync } from "node:fs";
import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";
import { MACHINE_NAME } from "./machine.ts";
import { hcOn, lineProcesses, linesDialed, machineRow, newOn, redialedSince } from "./machine-switch.ts";

// The line to another machine breaks in the middle of a word, and the core dials a new one within milliseconds: the
// machine never shows as away, and the core drops what was on the old line. The program may get the word's beginning, never
// a word with a hole in it, and the person is told that the rest was not sent (#2003, #5286).
test.use({ serviceWorkers: "block" });
test.setTimeout(120_000);

const WORD = "abcdefghijklmnopqrst";
const ROUNDS = 5;
const notice = (page: Page): Locator => page.locator("[data-held-input]");

/** The width the core's terminal at `address` has there, in cells. */
const colsOf = (address: string): number => {
  const terminal: unknown = JSON.parse(hcOn("machine", ["get", address.slice(MACHINE_NAME.length + 1), "--json"]));
  return Number(Reflect.get(Object(terminal), "cols"));
};
/** The core says in the terminal that its line broke, and in one that is narrower than this only "[line lost]". */
const SENTENCE = `[line to ${MACHINE_NAME} lost; reconnecting...]`.length;

for (const [where, narrow] of [
  ["", false],
  [" in a narrow pane", true],
] as const)
  test(`keys typed as the machine's line breaks and comes back at once${where}: no hole in the word, and the person is told`, async ({
    page,
  }, info) => {
    await page.goto("/");
    await expect(machineRow(page)).toContainText("connected", { timeout: 40_000 });
    await newOn(page).click({ force: true });
    const focused = page.locator('[data-focused="true"] [data-terminal]');
    await expect(focused).toHaveAttribute("data-terminal", new RegExp(`^${MACHINE_NAME}/t`), { timeout: 15_000 });
    const address = (await focused.getAttribute("data-terminal")) ?? "";
    const terminal = page.locator(`[data-terminal="${address}"]`);
    const file = info.outputPath("got");
    const got = (): string => (existsSync(file) ? readFileSync(file, "latin1") : "");
    const opened = [address];
    /** Each split halves the pane the word is typed in: the new one opens beside it, and the focus goes there. */
    const splitRight = async (): Promise<void> => {
      await terminal.click();
      const known = opened.at(-1) ?? "";
      await page.getByRole("button", { name: "Split right" }).first().click();
      await expect(focused).not.toHaveAttribute("data-terminal", address, { timeout: 15_000 });
      await expect(focused).not.toHaveAttribute("data-terminal", known, { timeout: 15_000 });
      opened.push((await focused.getAttribute("data-terminal")) ?? "");
    };
    try {
      await expect(terminal).toContainText("$", { timeout: 15_000 });
      if (narrow) {
        await splitRight();
        await splitRight();
      }
      await terminal.getByRole("textbox").focus();
      await expect.poll(() => colsOf(address) < SENTENCE, { timeout: 15_000 }).toBe(narrow);
      await page.keyboard.type(`stty raw -echo; echo rec''ording; cat > ${file}`);
      await page.keyboard.press("Enter");
      await expect(terminal).toContainText("recording", { timeout: 20_000 });

      const round = async (left: number): Promise<void> => {
        if (left === 0) return;
        const start = got().length;
        // Every added machine's dials are noted together: the latest can be of one that an earlier spec added and stopped.
        await expect.poll(() => lineProcesses().length, { timeout: 15_000 }).toBe(1);
        const [serving = Number.NaN] = lineProcesses();
        const dialed = linesDialed();
        const typing = page.keyboard.type(WORD, { delay: 30 });
        // The word is under way at the machine.
        await expect.poll(() => got().length - start, { intervals: [5], timeout: 15_000 }).toBeGreaterThan(3);
        process.kill(serving, "SIGKILL");
        await typing;
        await expect.poll(() => redialedSince(dialed), { timeout: 15_000 }).toBe(true);
        // A line that breaks between two keys can lose none, and then there is nothing to tell.
        const told = (): Promise<boolean> => notice(page).isVisible();
        const whole = (): boolean => got().slice(start).startsWith(WORD);
        await expect.poll(async () => whole() || (await told()), { timeout: 15_000 }).toBe(true);
        // #5322: the machine was added by hand, so its line still runs what was typed when it is back.
        if (await told()) await expect(notice(page)).toContainText("Typed input may still run later");
        const typeOn = async (): Promise<void> => {
          if (await told()) await notice(page).getByRole("button", { name: "Type on", exact: true }).click();
          await terminal.getByRole("textbox").focus();
          await page.keyboard.press("0");
        };
        await typeOn();
        // The word can be whole a moment before the person is told that it might not be: that key was held.
        const goesOn = async (): Promise<boolean> => {
          if (!got().endsWith("0") && (await told())) await typeOn();
          return got().endsWith("0");
        };
        await expect.poll(goesOn, { timeout: 20_000 }).toBe(true);
        const arrived = got().slice(start, -1);
        expect(WORD.startsWith(arrived), `arrived: ${arrived}`).toBe(true);
        return round(left - 1);
      };
      await round(ROUNDS);
    } finally {
      for (const each of opened) hcOn("machine", ["kill", each.slice(MACHINE_NAME.length + 1)]);
    }
  });
