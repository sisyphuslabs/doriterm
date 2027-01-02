// A reader up in a phone's history, with text selected, whose connection drops while a wider window is beside it: the
// line at the top of the view and the selection stay, with the repaint made for that window and without one (#5540).
import type { Locator, Page } from "@playwright/test";
import { coreSize } from "./core-size.ts";
import { expect, test } from "./fixtures.ts";
import { routeHcSocket } from "./hc-socket.ts";
import { seedLayout } from "./layout-doc.ts";
import { hcOn } from "./machine-switch.ts";
import { endOwnTerminals } from "./own-terminals.ts";
import { PHONE } from "./phone-key-bar.ts";
import { secondDevice } from "./second-device.ts";
import { pointOnRowStart } from "./terminal-points.ts";
import { Touch } from "./touch.ts";

endOwnTerminals();
test.use({ serviceWorkers: "block", ...PHONE, actionTimeout: 20_000 });

/**
 * Notes the line at the top of the view as each frame from now on is painted: each change once. Looked at by a resize
 * observer, which runs once a frame's callbacks have drawn and before its paint: looked at in a callback or a timer, the
 * view could be between a resize and its drawing, which nobody sees.
 */
const watch = (terminal: Locator): Promise<void> =>
  terminal.evaluate((element) => {
    const seen: string[] = [];
    Reflect.set(globalThis, "__tops", seen);
    const box = document.createElement("div");
    box.style.cssText = "position:fixed;visibility:hidden;height:1px;width:1px";
    document.body.append(box);
    new ResizeObserver(() => {
      const from = element.getBoundingClientRect().top;
      const top = [...element.querySelectorAll(".term-row")].find(
        (row) => row.getBoundingClientRect().bottom > from + 0.5,
      );
      const now = top?.textContent?.trim() ?? "";
      if (seen.at(-1) !== now) seen.push(now);
      requestAnimationFrame(() => (box.style.width = box.style.width === "1px" ? "2px" : "1px"));
    }).observe(box);
  });
const topsSeen = (page: Page): Promise<string[]> => page.evaluate(() => Reflect.get(globalThis, "__tops"));

/** The text drawn as selected: a held finger's is the app's own highlight, not the document's selection. */
const selectedText = (page: Page): Promise<string> =>
  page.evaluate(() => [...(CSS.highlights.get("term-selection") ?? [])].map(String).join("\n").trim());

/** Holds a finger on the fourth line in view, which selects its text. */
async function selectLine(page: Page, terminal: Locator): Promise<string> {
  const lineInView = (): Promise<string> =>
    terminal.evaluate((element) => {
      const from = element.getBoundingClientRect().top;
      const rows = [...element.querySelectorAll(".term-row")].filter((row) => row.getBoundingClientRect().top > from);
      return rows[3]?.textContent?.trim() ?? "";
    });
  // The rows there are drawn a frame after the scroll.
  await expect.poll(lineInView).toMatch(/^row40\d$/);
  const line = await lineInView();
  const at = await pointOnRowStart(terminal, line);
  const touch = await Touch.on(page);
  await touch.down(at);
  await expect.poll(() => selectedText(page)).toMatch(/^row\d+$/);
  await touch.up(at);
  return selectedText(page);
}

/** The start of a core's first paint of an attach (packages/client/src/first-paint.ts). */
const PAINT = "\u0018\u001b[!p";

for (const use of ["sized the terminal", "watched only"] as const)
  for (const repaint of ["printed meanwhile", "nothing printed", "no repaint"] as const)
    test(`a reader on a phone that ${use} keeps their line and selection over a reconnect: ${repaint}`, async ({
      page,
      browser,
    }) => {
      test.slow();
      const name = `reader-${use.split(" ")[0]}-${repaint}`.replaceAll(" ", "-");
      const shell = ["env", "PS1=$ ", "bash", "--norc", "--noprofile", "-i"];
      const { address } = JSON.parse(hcOn("host", ["run", "--bg", "--name", name, "--", ...shell])) as {
        address: string;
      };
      seedLayout([{ id: `tb-${name}`, root: [{ pane: "p1", terminal: address }] }]);
      const desk = await secondDevice(browser, { width: 1280, height: 900 });
      try {
        await desk.goto(`/?t=${encodeURIComponent(`local:${address}`)}`);
        const onDesk = desk.locator(`[data-terminal="${address}"]`);
        await onDesk.getByRole("textbox").focus({ timeout: 20_000 });
        await desk.keyboard.type("for i in $(seq 1 900); do echo row$i; done\n");
        await expect(onDesk).toContainText("row900");
        const wide = coreSize(address);
        const link = await routeHcSocket(page);
        await page.goto(`/?t=${encodeURIComponent(`local:${address}`)}`);
        const terminal = page.locator(`[data-terminal="${address}"]:visible`);
        await expect(terminal).toContainText("row900", { timeout: 20_000 });
        if (use === "sized the terminal") {
          await terminal.getByRole("textbox").focus();
          await page.keyboard.type("echo phone\n");
          await expect.poll(() => coreSize(address)).not.toBe(wide);
        }
        await terminal.hover();
        await page.mouse.wheel(0, -300);
        await expect
          .poll(() => terminal.evaluate((element) => element.scrollHeight - element.clientHeight - element.scrollTop))
          .toBeGreaterThan(100);
        // Well up in the history, so that the line can be at the top at the wide window's smaller scale too, and part of the
        // way into it, so that no rounding makes it the next one.
        await terminal.evaluate((element) => {
          const row = element.querySelector(".term-row")?.getBoundingClientRect().height ?? 0;
          element.scrollTop = Number.parseFloat(getComputedStyle(element).paddingTop) + 400.3 * row;
        });
        const selected = await selectLine(page, terminal);
        await watch(terminal);
        // The line they are on now is noted before the link goes: without it, a jump would leave one line noted too.
        await expect.poll(() => topsSeen(page)).toHaveLength(1);

        const dials = link.opened();
        await link.drop(true);
        await expect.poll(() => coreSize(address)).toBe(wide);
        if (repaint === "printed meanwhile") {
          await onDesk.getByRole("textbox").focus();
          await desk.keyboard.type("seq 9000 9060\n");
          await expect(onDesk).toContainText("9060");
        }
        if (repaint === "no repaint") link.holdFromHost(PAINT);
        const painted = (): number => link.received().filter((frame) => frame.includes(PAINT)).length;
        const paints = painted();
        const reads = (): number => link.sent().filter((frame) => frame.includes('"method":"terminal.read"')).length;
        const asked = reads();
        link.restore();
        await expect.poll(() => link.opened(), { timeout: 30_000 }).toBeGreaterThan(dials);
        await expect.poll(reads, { timeout: 15_000 }).toBeGreaterThan(asked);
        if (repaint !== "no repaint") await expect.poll(painted, { timeout: 15_000 }).toBeGreaterThan(paints);
        // The repaint is drawn within its hold: a hundred frames later nothing of it is still to come.
        await page.evaluate(
          () =>
            new Promise<void>((resolve) => {
              let left = 100;
              const next = (): void => void (left-- > 0 ? requestAnimationFrame(next) : resolve());
              next();
            }),
        );
        expect.soft(await topsSeen(page)).toHaveLength(1);
        expect(await selectedText(page)).toBe(selected);
      } finally {
        await desk.context().close();
      }
    });
