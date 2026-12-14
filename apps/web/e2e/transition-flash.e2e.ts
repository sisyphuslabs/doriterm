import { atRest } from "./at-rest.ts";
import { watchFlashes } from "./flash-frames.ts";
import { expect, test } from "./fixtures.ts";
import { PHONE } from "./phone-key-bar.ts";
import {
  APPROVAL_CASES,
  DESKTOP_CASES,
  endAskingAgent,
  type FlashCase,
  PHONE_CASES,
  TABLET_CASES,
} from "./transition-flash-cases.ts";

// Every screen transition ends on its last frame, with no frame on the way that is unlike both of its neighbours
// (#3332): a layer drawn for one frame over the screen it should stay under, a screen painted empty before its content,
// a style reset for a frame. Each transition is watched at every state the page could paint (flash-frames.ts).

test.use({ serviceWorkers: "block" });

const watch = (cases: readonly FlashCase[]): void => {
  for (const flashCase of cases) {
    test(`${flashCase.name}: no frame flashes`, async ({ page }) => {
      test.setTimeout(120_000);
      await flashCase.setup(page);
      const flashes = await watchFlashes(page);
      await flashCase.act(page);
      await atRest(page);
      expect(await flashes()).toEqual([]);
    });
  }
};

test.describe("phone", () => {
  test.use({ ...PHONE });
  watch(PHONE_CASES);
  test.describe("approval", () => {
    test.afterEach(endAskingAgent);
    watch(APPROVAL_CASES);
  });
});

test.describe("tablet", () => {
  test.use({ viewport: { width: 820, height: 1180 }, hasTouch: true, isMobile: true });
  watch(TABLET_CASES);
});

test.describe("desktop", () => {
  test.use({ viewport: { width: 1280, height: 800 } });
  watch(DESKTOP_CASES);
});
