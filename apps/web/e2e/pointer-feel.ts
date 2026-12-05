// Hover and press by the input of each event, not the device (#3459 P1, design 3.2). Chromium's blink settings give a
// page the pointer media of a device Playwright cannot emulate (an iPad with a trackpad: a coarse primary pointer that
// cannot hover, and a fine one beside it that can), and CDP touch events are a real finger's PointerEvents
// (pointerType "touch"), with no touch emulation that would switch the mouse's hover off.
import type { Page } from "@playwright/test";
import { expect } from "./fixtures.ts";

/** ui::PointerType and ui::HoverType bits, as --blink-settings takes them. */
const POINTER = { coarse: 2, fine: 4 } as const;
const HOVER = { none: 1, hover: 2 } as const;

export const IPAD_WITH_TRACKPAD = [
  `--blink-settings=primaryPointerType=${POINTER.coarse},availablePointerTypes=${POINTER.coarse | POINTER.fine},` +
    `primaryHoverType=${HOVER.none},availableHoverTypes=${HOVER.none | HOVER.hover}`,
];

export const TOUCHSCREEN_LAPTOP = [
  `--blink-settings=primaryPointerType=${POINTER.fine},availablePointerTypes=${POINTER.coarse | POINTER.fine},` +
    `primaryHoverType=${HOVER.hover},availableHoverTypes=${HOVER.none | HOVER.hover}`,
];

/** A box drawn with the app's own `hover:` and `active:` classes, from the built stylesheet. */
export async function addProbe(page: Page): Promise<void> {
  await page.evaluate(() => {
    const probe = document.createElement("button");
    probe.id = "pointer-probe";
    probe.className = "fixed top-40 left-40 z-50 size-40 bg-background hover:bg-hover active:bg-selected";
    document.body.append(probe);
  });
}

const PROBE = { x: 240, y: 240 } as const;

/** The probe's fill after the page has drawn what the last event changed. */
export const fill = (page: Page): Promise<string> =>
  page.evaluate(
    () =>
      new Promise<string>((done) =>
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            const probe = document.getElementById("pointer-probe");
            done(probe === null ? "" : getComputedStyle(probe).backgroundColor);
          }),
        ),
      ),
  );

/** The fills the probe can take: at rest, under a hovering pointer, while pressed. */
export async function fills(page: Page): Promise<{ readonly rest: string; readonly hover: string; readonly press: string }> {
  return page.evaluate(() => {
    const colour = (name: string): string => {
      const swatch = document.createElement("div");
      swatch.style.backgroundColor = `var(--${name})`;
      document.body.append(swatch);
      const value = getComputedStyle(swatch).backgroundColor;
      swatch.remove();
      return value;
    };
    return { rest: colour("background"), hover: colour("hover"), press: colour("selected") };
  });
}

export const mouseOver = async (page: Page): Promise<void> => {
  await page.mouse.move(PROBE.x - 10, PROBE.y - 10);
  await page.mouse.move(PROBE.x, PROBE.y);
};

export const mouseAway = (page: Page): Promise<void> => page.mouse.move(5, 700);

/** A finger on the probe: `during` runs while it is down. */
export async function fingerTap(page: Page, during: () => Promise<void>): Promise<void> {
  const session = await page.context().newCDPSession(page);
  await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: PROBE.x, y: PROBE.y }] });
  await during();
  await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await session.detach();
}

/** The whole rule, on whichever device the file emulates. */
export async function expectFeelByInput(page: Page): Promise<void> {
  await page.goto("/");
  await expect(page.locator("#root")).not.toBeEmpty({ timeout: 20_000 });
  await addProbe(page);
  const colours = await fills(page);
  expect(colours.hover).not.toBe(colours.rest);
  await mouseAway(page);
  expect(await fill(page)).toBe(colours.rest);
  // A trackpad or a mouse hovers, on the next frame.
  await mouseOver(page);
  expect(await fill(page)).toBe(colours.hover);
  await mouseAway(page);
  expect(await fill(page)).toBe(colours.rest);
  // A finger presses, and never hovers: not while it is down, not once it has lifted.
  await fingerTap(page, async () => expect(await fill(page)).toBe(colours.press));
  expect(await fill(page)).toBe(colours.rest);
  expect(await page.evaluate(() => document.documentElement.dataset["pointer"])).toBe("touch");
  // The trackpad again: hover comes back with it.
  await mouseAway(page);
  await mouseOver(page);
  expect(await fill(page)).toBe(colours.hover);
}
