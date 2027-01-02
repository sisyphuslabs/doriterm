// #5902: a keyboard that slides up changes the screen's height step by step. The program in the terminal hears the last.
import { FrameKind } from "@doriface/protocol";
import { atRest } from "./at-rest.ts";
import { coreSize, gridSize } from "./core-size.ts";
import { expect, test } from "./fixtures.ts";
import { type HcSocket, routeHcSocket } from "./hc-socket.ts";
import type { Page } from "@playwright/test";
import { SCREEN_SETTLE_MS } from "../src/terminal/screen-settle.ts";
import { openPhoneTerminal, PHONE } from "./phone-key-bar.ts";

test.use({ serviceWorkers: "block", ...PHONE });

const KEYBOARD = 336;
const STEPS = 12;
const HEADER_BYTES = 9;

/** The sizes the page gave the program, as rows and columns (coreSize). */
const sizesSent = (link: HcSocket): string[] =>
  link
    .sentFrames()
    .filter((frame) => frame.readUInt8(4) === FrameKind.Resize && frame.length === HEADER_BYTES + 4)
    .map((frame) => `${frame.readUInt16LE(HEADER_BYTES + 2)} ${frame.readUInt16LE(HEADER_BYTES)}`);

/** Slides the keyboard, a step a frame; how often the page stood still between two steps for as long as it waits for the last. */
const slide = (page: Page, down: boolean): Promise<number> =>
  page.evaluate(
    async ({ keyboard, steps, closes, wait }) => {
      const set = Reflect.get(window, "softKeyboard") as (px: number) => void;
      let pauses = 0;
      let at = performance.now();
      for (let step = 1; step <= steps; step += 1) {
        set(Math.round((keyboard * (closes ? steps - step : step)) / steps));
        // oxlint-disable-next-line no-await-in-loop -- one frame after the other, as a keyboard slides
        await new Promise((resolve) => requestAnimationFrame(resolve));
        const now = performance.now();
        if (now - at >= wait) pauses += 1;
        at = now;
      }
      return pauses;
    },
    { keyboard: KEYBOARD, steps: STEPS, closes: down, wait: SCREEN_SETTLE_MS },
  );

test("a keyboard sliding down and up again gives the program one size each way", async ({ page }) => {
  const link = await routeHcSocket(page);
  const terminal = await openPhoneTerminal(page);
  const address = (await terminal.getAttribute("data-terminal")) ?? "";
  await atRest(page);
  await expect.poll(() => coreSize(address)).toBe(await gridSize(terminal));
  /* oxlint-disable no-await-in-loop -- one way after the other */
  for (const down of [true, false]) {
    const before = sizesSent(link).length;
    const from = coreSize(address);
    const pauses = await slide(page, down);
    await expect.poll(() => coreSize(address)).not.toBe(from);
    await atRest(page);
    await expect.poll(async () => coreSize(address) === (await gridSize(terminal))).toBe(true);
    const sent = sizesSent(link).slice(before);
    expect(sent.at(-1)).toBe(coreSize(address));
    // A busy machine can stand still between two steps for longer than the wait: that is an end, and its size goes out.
    expect(sent.length).toBeLessThanOrEqual(1 + pauses);
  }
  /* oxlint-enable no-await-in-loop */
});
