import { expect, openNewTerminal, test } from "./fixtures.ts";
import { endAgent } from "./agents.ts";
import { routeHcSocket } from "./hc-socket.ts";

test.use({ serviceWorkers: "block" });

const opened: string[] = [];
test.afterEach(() => {
  for (const address of opened.splice(0)) endAgent("host", address);
});

const LAST = 2500;
const FLOOD_END = "open-slow-flood-end";
/** Lines whose last 2,100 carry six colors each: their 2,000-line attach replay is a few hundred KB. */
const FLOOD = `c=$(for k in 1 2 3 4 5 6; do printf '\\033[38;5;%dmx' $((k*31)); done); for i in $(seq 1 ${LAST}); do if [ $i -gt ${LAST - 2100} ]; then echo "line-$i $c"; else echo line-$i; fi; done; printf '\\033[0m\\033]2;${FLOOD_END}\\007'`;
/** Slower than a credit window in a 1.5 s span: a hold by timing alone let a replay go part way on such a link. */
const SLOW_LINK_BYTES_PER_SECOND = 40_000;

/**
 * A view opened anew (a reload, a PWA the OS discarded, a phone opening a running terminal) has the core's first paint
 * played into it. Over a slow link the paint arrives in pieces further apart than the replay's quiet window and its
 * spans write a trickle, so a hold by timing let it go part way and the rest walked the history past the person from
 * the top (#3148). The core's paint is held to its end mark: the first frame drawn is the end of the history.
 */
test("a view opened anew over a slow link draws the end of the history first, never older lines (#3148)", async ({
  page,
}) => {
  test.slow();
  const link = await routeHcSocket(page);
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  const address = (await terminal.getAttribute("data-terminal")) ?? "";
  opened.push(address);
  await terminal.getByRole("textbox").focus();
  await page.keyboard.type(FLOOD);
  await page.keyboard.press("Enter");
  await expect(terminal).toHaveAttribute("aria-label", `${FLOOD_END} output`, { timeout: 60_000 });

  link.delay(100);
  link.throttle(SLOW_LINK_BYTES_PER_SECOND);
  // Every frame of the new page, the highest line-N its screen rows show.
  await page.addInitScript(() => {
    const seen: number[] = [];
    const sample = (): void => {
      let last = 0;
      for (const row of document.querySelectorAll(".term-grid .term-row:not(.term-scrollback-row)"))
        for (const match of (row.textContent ?? "").matchAll(/line-(\d+)/g)) last = Math.max(last, Number(match[1]));
      if (last > 0) seen.push(last);
      requestAnimationFrame(sample);
    };
    Reflect.set(window, "__seen", seen);
    requestAnimationFrame(sample);
  });
  await page.reload();
  const again = page.locator(`[data-terminal="${address}"]`);
  await expect(again).toContainText(`line-${LAST}`, { timeout: 90_000 });
  const seen = (await page.evaluate(() => Reflect.get(window, "__seen"))) as number[];
  expect(seen.length).toBeGreaterThan(0);
  expect(seen.filter((line) => line !== LAST)).toEqual([]);
});
