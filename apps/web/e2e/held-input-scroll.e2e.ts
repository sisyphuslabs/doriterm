import type { Locator, Page } from "@playwright/test";
import { expect, openNewTerminal, test } from "./fixtures.ts";
import { type HcSocket, routeHcSocket } from "./hc-socket.ts";
import { openPhoneTerminal, PHONE } from "./phone-key-bar.ts";
import { fromEnd, leaveEndAsReader, scrolledRowsDrawn } from "./reader-scroll.ts";
import { swipe } from "./touch-swipe.ts";
import { HOLD_MS } from "../src/terminal/held-input.ts";

// #5286: after a key that was not sent nothing the person types is sent, and they look for the start of their line: the
// history scrolls whatever program runs, and a key that is not sent leaves them where they read.
test.use({ serviceWorkers: "block" });
test.setTimeout(90_000);

const TRACKS_MOUSE = "printf '\\033[?1000h\\033[?1006h'; ";

/** 300 lines, the last by a program that shows every byte it is sent; then a key that is not sent, and the line back. */
async function held(page: Page, socket: HcSocket, terminal: Locator, before = "", phone = false): Promise<void> {
  await page.keyboard.type(`${before}seq -f 'line-%g' 1 300; echo rea''dy; cat -v`);
  await page.keyboard.press("Enter");
  await expect(terminal).toContainText("ready", { timeout: 20_000 });
  const opened = socket.opened();
  await socket.drop(true);
  await expect(page.getByRole("status").filter({ hasText: "Reconnecting" })).toBeVisible({ timeout: 20_000 });
  await page.keyboard.type("x");
  if (phone) await page.clock.runFor(HOLD_MS);
  await expect(page.locator("[data-held-input]")).toBeVisible({ timeout: 20_000 });
  socket.restore();
  await expect.poll(socket.opened, { timeout: 20_000 }).toBeGreaterThan(opened);
  await expect(page.getByRole("status").filter({ hasText: "Reconnecting" })).toHaveCount(0, { timeout: 20_000 });
}

test("the wheel scrolls the history of a program that tracks the mouse", async ({ page }) => {
  const socket = await routeHcSocket(page);
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  await terminal.getByRole("textbox").focus();
  await held(page, socket, terminal, TRACKS_MOUSE);
  await terminal.hover();
  await page.mouse.wheel(0, -400);
  await expect.poll(() => fromEnd(terminal)).toBeGreaterThan(300);
  await expect(terminal).not.toContainText("^[[<");
});

test("on the alternate screen the wheel moves nothing and reaches no program", async ({ page }) => {
  const socket = await routeHcSocket(page);
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  await terminal.getByRole("textbox").focus();
  await held(page, socket, terminal, `${TRACKS_MOUSE}printf '\\033[?1049h'; `);
  await terminal.hover();
  await page.mouse.wheel(0, -400);
  await page.keyboard.type("y");
  expect(await fromEnd(terminal)).toBeLessThan(5);
  await expect(terminal).not.toContainText("^[[<");
});

/** Types a syllable the way an input method does, and returns the places the view had in the frames meanwhile. */
async function framesOfSyllable(page: Page, terminal: Locator): Promise<number[]> {
  await terminal.evaluate((element) => {
    const seen = new Set<number>();
    Reflect.set(globalThis, "__places", seen);
    const look = (): void => {
      seen.add(element.scrollHeight - element.clientHeight - element.scrollTop);
      requestAnimationFrame(look);
    };
    look();
  });
  const cdp = await page.context().newCDPSession(page);
  for (const text of ["ㅎ", "하", "한"]) {
    // oxlint-disable-next-line no-await-in-loop -- one syllable grows key by key
    await cdp.send("Input.imeSetComposition", { text, selectionStart: 1, selectionEnd: 1 });
    // oxlint-disable-next-line no-await-in-loop -- each step is drawn before the next
    await scrolledRowsDrawn(terminal);
  }
  await cdp.send("Input.insertText", { text: "한" });
  await scrolledRowsDrawn(terminal);
  return terminal.evaluate(() => [...(Reflect.get(globalThis, "__places") as Set<number>)]);
}

test("a syllable typed while nothing is held takes the reader to the end, as any key", async ({ page }) => {
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  await terminal.getByRole("textbox").focus();
  await page.keyboard.type("seq -f 'line-%g' 1 300; echo rea''dy; cat");
  await page.keyboard.press("Enter");
  await expect(terminal).toContainText("ready", { timeout: 20_000 });
  await leaveEndAsReader(terminal);
  await framesOfSyllable(page, terminal);
  await expect.poll(() => fromEnd(terminal)).toBeLessThan(5);
  await expect(terminal).toContainText("한");
});

test("a key, a paste or a syllable that is not sent leaves the reader where they are", async ({ page }) => {
  const socket = await routeHcSocket(page);
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  await terminal.getByRole("textbox").focus();
  await held(page, socket, terminal);
  await leaveEndAsReader(terminal);
  const place = await fromEnd(terminal);
  await page.keyboard.type("old");
  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowUp");
  expect(await fromEnd(terminal), "keys").toBe(place);
  await terminal.getByRole("textbox").evaluate((field) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", "pasted");
    field.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
  });
  expect(await fromEnd(terminal), "a paste").toBe(place);
  // The browser scrolls the field into view when text goes into it: that must not show for a single frame either.
  expect(await framesOfSyllable(page, terminal), "every frame of a syllable").toEqual([place]);
  expect(await fromEnd(terminal), "a syllable").toBe(place);
  await expect(terminal).not.toContainText("pasted");
});

test.describe("on a phone", () => {
  test.use({ ...PHONE });

  test("a finger scrolls the history of a program that tracks the mouse, on the notice as well", async ({ page }) => {
    await page.clock.install();
    const socket = await routeHcSocket(page);
    const terminal = await openPhoneTerminal(page);
    await held(page, socket, terminal, TRACKS_MOUSE, true);
    // Begun on the notice, which covers much of a phone's terminal: only its buttons are its own.
    const notice = await page.locator("[data-held-input]").boundingBox();
    const from = (notice?.y ?? 0) + 8;
    await swipe(page, 180, 180, 300, 12, from, from + 120);
    await expect.poll(() => fromEnd(terminal)).toBeGreaterThan(100);
    await expect(terminal).not.toContainText("^[[<");
  });
});
