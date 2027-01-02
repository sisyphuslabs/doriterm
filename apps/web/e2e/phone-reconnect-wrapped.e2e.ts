// A phone and a wide window on one terminal: the phone loses its connection, the program is drawn for the wide window
// meanwhile, and the phone's lines wrap where that window's do not (#5540).
import type { Locator, Page } from "@playwright/test";
import { coreSize, gridSize } from "./core-size.ts";
import { expect, test } from "./fixtures.ts";
import { routeHcSocket } from "./hc-socket.ts";
import { seedLayout } from "./layout-doc.ts";
import { hcOn } from "./machine-switch.ts";
import { endOwnTerminals } from "./own-terminals.ts";
import { PHONE } from "./phone-key-bar.ts";
import { secondDevice } from "./second-device.ts";

endOwnTerminals();
test.use({ serviceWorkers: "block", ...PHONE, actionTimeout: 20_000 });

const PROMPT = "mina@studio:~/garden$";

/** The rows the page holds, each by its place from the top of the history, and where the view stands. */
const rowsIn = (terminal: Locator) =>
  terminal.evaluate((element) => {
    const view = element.getBoundingClientRect().top - element.scrollTop;
    const rows = [...element.querySelectorAll(".term-row")].map((row) => {
      const { top, height } = row.getBoundingClientRect();
      return { at: Math.round(top - view), height, text: row.textContent ?? "" };
    });
    return { rows, top: element.scrollTop, end: element.scrollHeight - element.clientHeight };
  });

/**
 * What the view draws, history and screen, as lines: a row that fills the grid goes on in the next one. Scrolled by wheel,
 * as a reconnected view goes back to its place for anything but the reader's own input.
 */
async function linesOf(page: Page, terminal: Locator): Promise<string> {
  const found = new Map<number, string>();
  await terminal.hover();
  await expect
    .poll(async () => {
      await page.mouse.wheel(0, -100_000);
      const { rows, top } = await rowsIn(terminal);
      // The page holds the history's rows only near the view: the first is there once one stands at the top.
      return top === 0 && rows.some(({ at, height }) => at < height);
    })
    .toBe(true);
  /* oxlint-disable no-await-in-loop -- one view after the other */
  for (let seen = await rowsIn(terminal); ; seen = await rowsIn(terminal)) {
    for (const { at, text } of seen.rows) found.set(at, text);
    const { top, end } = seen;
    if (top >= end - 1) break;
    await page.mouse.wheel(0, 200);
    await expect.poll(async () => (await rowsIn(terminal)).top).toBeGreaterThan(top);
  }
  /* oxlint-enable no-await-in-loop */
  return [...found]
    .toSorted(([a], [b]) => a - b)
    .map(([, text]) => (text.trimEnd().length === text.length ? text : `${text.trimEnd()}\n`))
    .join("")
    .trim();
}

/** The other window's height: with more rows than the phone, with fewer, or no window at all. */
const DESKS = { "a tall wide window": 1100, "a low wide window": 480, "no other window": null } as const;

for (const beside of ["a tall wide window", "a low wide window", "no other window"] as const)
  for (const commands of [1, 3, 14])
    test(`a phone beside ${beside} keeps every line once and its prompt's row over a reconnect, after ${commands} wrapped`, async ({
      page,
      browser,
    }) => {
      test.slow();
      const height = DESKS[beside];
      const name = `wrapped-${commands}-${height ?? "alone"}`;
      const shell = ["env", `PS1=${PROMPT} `, "bash", "--norc", "--noprofile", "-i"];
      const { address } = JSON.parse(hcOn("host", ["run", "--bg", "--name", name, "--", ...shell])) as {
        address: string;
      };
      seedLayout([{ id: `tb-${name}`, root: [{ pane: "p1", terminal: address }] }]);
      const desk = height === null ? null : await secondDevice(browser, { width: 1280, height });
      try {
        if (desk !== null) {
          await desk.goto(`/?t=${encodeURIComponent(`local:${address}`)}`);
          const onDesk = desk.locator(`[data-terminal="${address}"]`);
          await onDesk.getByRole("textbox").focus({ timeout: 20_000 });
          await expect(onDesk).toContainText(PROMPT, { timeout: 20_000 });
        }
        const link = await routeHcSocket(page);
        await page.goto(`/?t=${encodeURIComponent(`local:${address}`)}`);
        const terminal = page.locator(`[data-terminal="${address}"]:visible`);
        await expect(terminal).toContainText(PROMPT, { timeout: 20_000 });
        await terminal.getByRole("textbox").focus();
        await page.keyboard.type("clear\n");
        await expect.poll(() => coreSize(address)).toBe(await gridSize(terminal));
        const expected: string[] = [];
        /* oxlint-disable no-await-in-loop -- one command after the other */
        for (let at = 1; at <= commands; at += 1) {
          expected.push(
            `${PROMPT} echo water the tomatoes on $((40+${at})) days`,
            `water the tomatoes on ${40 + at} days`,
          );
          await page.keyboard.type(`echo water the tomatoes on $((40+${at})) days\n`);
          await expect(terminal).toContainText(`water the tomatoes on ${40 + at} days`);
        }
        /* oxlint-enable no-await-in-loop */
        await expect.poll(() => linesOf(page, terminal)).toBe([...expected, PROMPT].join("\n"));
        const narrow = coreSize(address);

        const dials = link.opened();
        await link.drop(true);
        await expect.poll(() => coreSize(address)).not.toBe(narrow);
        // Printed at the wide window's size, where the phone never saw it. No blanks: linesOf takes one at a row's end for the line's.
        if (desk !== null) {
          const away = "the-wide-window-waters-the-beans-and-the-peas-while-the-phone-is-away";
          await desk.locator(`[data-terminal="${address}"]`).getByRole("textbox").focus();
          await desk.keyboard.type(`echo ${away}\n`);
          expected.push(`${PROMPT} echo ${away}`, away);
          await expect(desk.locator(`[data-terminal="${address}"]`)).toContainText(new RegExp(`${away}[^]*${away}`));
        }
        link.restore();
        await expect.poll(() => link.opened(), { timeout: 30_000 }).toBeGreaterThan(dials);
        await expect(terminal).toContainText(expected.at(-1)?.slice(-20) ?? "", { timeout: 15_000 });

        // Alone, the phone has its own size back before anything is typed; beside another window only typing gives it that.
        if (desk === null) await expect.poll(() => coreSize(address), { timeout: 15_000 }).toBe(narrow);
        // Typed on the prompt's own row, under everything that was there.
        await page.keyboard.type("echo and the $((1+1)) beds\n");
        await expect(terminal).toContainText("and the 2 beds", { timeout: 15_000 });
        await expect.poll(() => coreSize(address), { timeout: 15_000 }).toBe(narrow);
        await expect
          .poll(() => linesOf(page, terminal), { timeout: 10_000 })
          .toBe([...expected, `${PROMPT} echo and the $((1+1)) beds`, "and the 2 beds", PROMPT].join("\n"));
      } finally {
        await desk?.context().close();
      }
    });
