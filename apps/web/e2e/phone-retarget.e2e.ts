import type { Page } from "@playwright/test";
import { atRest } from "./at-rest.ts";
import { expect, test } from "./fixtures.ts";
import { endOwnTerminals } from "./own-terminals.ts";
import { openPhoneTerminal, PHONE } from "./phone-key-bar.ts";
import { AWAY } from "./push-layers.ts";
import { swipeWith } from "./touch-swipe.ts";

// A new command while a screen still moves takes it from where it is drawn (DESIGN.md 6, Retarget; #3459 U3): nothing
// jumps to the end of the old move or back to its start, and nothing the old move would have done at its end happens.

test.use({ serviceWorkers: "block", ...PHONE });

endOwnTerminals();

interface Frame {
  readonly terminal: number;
  /** Which peek layer is mounted under the screen (each element its own number), 0 for none. */
  readonly peek: number;
  readonly finger: number;
}

/** Records the terminal screen's left edge, its peek layer and the finger's x on every animation frame of a swipe. */
async function recordFrames(page: Page): Promise<void> {
  await page.evaluate(() => {
    const frames: Frame[] = [];
    const peeks = new Map<Element, number>();
    let finger = Number.NaN;
    Reflect.set(window, "__frames", frames);
    document.addEventListener("touchmove", (event) => (finger = event.touches[0]?.clientX ?? Number.NaN), {
      capture: true,
      passive: true,
    });
    document.addEventListener("touchend", () => (finger = Number.NaN), { capture: true, passive: true });
    const sample = (): void => {
      frames.push({
        terminal:
          document
            .querySelector("[data-terminal]")
            ?.closest("[data-push-layer]")
            ?.querySelector(".motion-push")
            ?.getBoundingClientRect().left ?? Number.NaN,
        peek: ((layer) => {
          if (layer === null) return 0;
          if (!peeks.has(layer)) peeks.set(layer, peeks.size + 1);
          return peeks.get(layer) ?? 0;
        })(document.querySelector('[data-push-layer="peek"]')),
        finger,
      });
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
}

/** How far the finger is ahead of the terminal screen's left edge. */
const gap = (frame: Frame): number => frame.finger - frame.terminal;

/**
 * Runs in the page: two frames on, a finger lands on the terminal screen 4 px in from where the spring of a swipe just
 * let go has it drawn, moves 2.5 px a frame for 24 frames and lifts, each touch on its own animation frame, so every
 * recorded frame pairs the finger with the screen it moved (a touch driven from the runner arrives frames late).
 * Returns where the screen's edge was when the finger landed.
 */
const regrab = (): Promise<number> =>
  new Promise((resolve) => {
    const screen = document
      .querySelector("[data-terminal]")
      ?.closest("[data-push-layer]")
      ?.querySelector(".motion-push");
    if (!(screen instanceof HTMLElement)) throw new Error("no terminal screen");
    const y = 420;
    let frame = 0;
    let x0 = 0;
    let target: Element = screen;
    const fire = (type: string, x: number): void => {
      const touch = new Touch({ identifier: 7, target, clientX: x, clientY: y });
      const touches = type === "touchend" ? [] : [touch];
      target.dispatchEvent(
        new TouchEvent(type, {
          bubbles: true,
          cancelable: true,
          touches,
          targetTouches: touches,
          changedTouches: [touch],
        }),
      );
    };
    const step = (): void => {
      frame += 1;
      if (frame === 2) {
        x0 = screen.getBoundingClientRect().left + 4;
        target = document.elementFromPoint(x0, y) ?? screen;
        fire("touchstart", x0);
      } else if (frame > 2 && frame <= 26) fire("touchmove", x0 + (frame - 2) * 2.5);
      else if (frame === 27) {
        fire("touchend", x0 + 60);
        resolve(x0 - 4);
        return;
      }
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });

const framesOf = (page: Page): Promise<Frame[]> => page.evaluate(() => Reflect.get(window, "__frames") as Frame[]);

const left = (element: Element): number => element.getBoundingClientRect().left;

/**
 * On the frozen animation clock, draws `element` `fraction` of the way (a quarter unless given) through each motion that
 * plays on it now, and returns how many it moved. A motion that has ended, which a forwards fill keeps listed, is left.
 */
const advanceSlide = (element: Element, fraction = 1 / 4): number => {
  const playing = element.getAnimations().filter((motion) => motion.playState === "running");
  for (const motion of playing) motion.currentTime = Number(motion.effect?.getComputedTiming().duration) * fraction;
  return playing.length;
};

test("Back pressed while the terminal screen still slides in turns it around where it is drawn", async ({ page }) => {
  await openPhoneTerminal(page);
  await page.getByRole("button", { name: "Back to agents" }).click();
  await atRest(page);
  // Hold the animation clock across Back: any difference between the two drawings is a jump, even on a busy runner.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Animation.enable");
  await cdp.send("Animation.setPlaybackRate", { playbackRate: 0 });
  await page.getByRole("banner").getByRole("button", { name: "New tab" }).click();
  const terminal = page.locator(".motion-push:has([data-terminal])");
  const under = page.locator('[data-push-layer="under"]');
  await terminal.evaluate(advanceSlide);
  await under.evaluate(advanceSlide);
  const terminalAtBack = await terminal.evaluate(left);
  const listAtBack = await under.evaluate(left);
  expect(terminalAtBack).toBeGreaterThan(60);
  expect(terminalAtBack).toBeLessThan(240);
  expect(listAtBack).toBeLessThan(0);

  await page.getByRole("button", { name: "Back to agents" }).dispatchEvent("click");
  const leaving = page.locator('[data-push-layer="leaving"]');
  await expect(leaving).toHaveCount(1);
  const list = page.locator('[data-push-layer="current"]');
  expect(Math.abs((await terminal.evaluate(left)) - terminalAtBack), "terminal jumped at Back").toBeLessThanOrEqual(1);
  expect(Math.abs((await list.evaluate(left)) - listAtBack), "list jumped at Back").toBeLessThanOrEqual(1);

  await leaving.evaluate(advanceSlide);
  await list.evaluate(advanceSlide);
  expect(await terminal.evaluate(left)).toBeGreaterThan(terminalAtBack);
  expect(await list.evaluate(left)).toBeGreaterThan(listAtBack);
  await cdp.send("Animation.setPlaybackRate", { playbackRate: 1 });
  await expect(page.locator(AWAY)).toHaveCount(0, { timeout: 20_000 });
});

test("a swipe that starts while the last one still springs back follows the finger from where the screen is", async ({
  page,
}) => {
  await openPhoneTerminal(page);
  await recordFrames(page);
  // Hold the animation clock from before the release, so the spring back waits where the test draws it however long the
  // runner takes to land the next finger: on the clock it has the screen under 40 px from rest about 160 ms after the
  // release (#3807). The swipe goes through this session, as closing another one would set the clock running. The clock
  // runs again before atRest, which waits for every motion to end.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Animation.enable");
  await cdp.send("Animation.setPlaybackRate", { playbackRate: 0 });
  // Short and slow: it springs back, and the second swipe grabs the screen on its way.
  await swipeWith(cdp, 4, 150, 400);
  // An eighth of the way through, the springs have the screen about 100 px from rest: between where the finger let it
  // go and where the springs end.
  const screen = page.locator(".motion-push:has([data-terminal])");
  expect(await screen.evaluate(advanceSlide, 1 / 8), "the release springs the screen back").toBe(1);
  const list = page.locator('[data-push-layer="peek"]');
  expect(await list.evaluate(advanceSlide, 1 / 8), "and the list under it").toBe(1);
  const from = await page.evaluate(() => (Reflect.get(window, "__frames") as Frame[]).length);
  const edge = await page.evaluate(regrab);
  await cdp.send("Animation.setPlaybackRate", { playbackRate: 1 });
  await atRest(page);
  expect(edge, "the screen was still springing back when the finger landed").toBeGreaterThan(40);
  const frames = (await framesOf(page)).slice(from);
  // From the move that claims the swipe on (10 px of travel), that move's own frame included, the screen is the finger's.
  const dragged = frames.filter((frame) => !Number.isNaN(frame.finger) && frame.finger >= edge + 4 + 10);
  expect(dragged.length).toBeGreaterThan(5);
  // Under the finger the screen keeps the distance it had to it when the finger landed, and the list stays under it.
  const first = dragged[0];
  if (first === undefined) throw new Error("no dragged frame");
  expect(dragged.filter((frame) => Math.abs(gap(frame) - gap(first)) > 24).map(gap)).toEqual([]);
  expect(dragged.filter((frame) => frame.peek === 0).length).toBe(0);
  // The screen under the finger is the one the first swipe uncovered, not a new mount of it.
  expect(new Set(frames.map((frame) => frame.peek).filter((peek) => peek !== 0)).size).toBe(1);
});
