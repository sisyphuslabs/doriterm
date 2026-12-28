import {
  card,
  endAsking,
  expectAtEndAcrossToggles,
  expectBelowOutput,
  expectFooterRowsShown,
  expectHeldViewAtEnd,
  expectP4Card,
  openThenAsk,
  output,
} from "./answer-below.ts";
import { atRest } from "./at-rest.ts";
import { expect, test } from "./fixtures.ts";
import { drawWithWebgl } from "./preedit-ink.ts";

// On an iPad and on a desktop the answer to a waiting agent sits under the output too, never over it (mockup P4, the
// rule "no overlay on the terminal", #3184), held as a phone holds it: no RESIZE as it appears, is answered or goes.
// At 820 the pty is narrower than Codex's long option row, which Codex wraps under its label: the card still offers
// every row (#3194).
const LAYOUTS = [
  { name: "iPad portrait 820", use: { viewport: { width: 820, height: 1180 }, hasTouch: true, isMobile: true } },
  { name: "iPad landscape 1194x834", use: { viewport: { width: 1194, height: 834 }, hasTouch: true, isMobile: true } },
  { name: "desktop 1440", use: { viewport: { width: 1440, height: 900 }, hasTouch: false, isMobile: false } },
] as const;

test.afterEach(endAsking);

for (const layout of LAYOUTS) {
  test.describe(layout.name, () => {
    test.use({ ...layout.use, serviceWorkers: "block" });

    for (const fixture of [
      {
        scenario: "permission",
        option: "1",
        key: "1",
        label: "Claude Code's permission",
        question: /^Do you want to proceed\?$/,
        options: ["1", "2", "3", "4"],
      },
      {
        scenario: "codex",
        option: "2",
        key: "p",
        label: "Codex's command approval",
        question: /^Would you like to run the following command\?$/,
        options: ["1", "2", "3"],
      },
    ] as const) {
      test(`${fixture.label}: the P4 card sits under the output, never resizes the pty, and presses option ${fixture.option}`, async ({
        page,
      }) => {
        const { asking, shown, resizes } = await openThenAsk(page, fixture.scenario, card(page));
        await expectBelowOutput(page, asking.address, shown);
        await expectP4Card(shown, fixture.question, fixture.options);
        expect(resizes()).toBe(0);
        const pressed = asking.keys().length;
        await shown.locator(`[data-option="${fixture.option}"]`).click();
        await expect.poll(() => asking.keys().slice(pressed), { timeout: 10_000 }).toEqual([fixture.key]);
        await expect(shown).toHaveCount(0, { timeout: 15_000 });
        await atRest(page);
        expect(resizes()).toBe(0);
      });
    }

    test("an omo agent waiting on keys: the strip sits under the output and never resizes the pty", async ({
      page,
    }) => {
      const strip = page.getByRole("group", { name: "Answer the waiting agent" });
      const { asking, shown, resizes } = await openThenAsk(page, "keys", strip);
      await expectBelowOutput(page, asking.address, shown);
      await expect(output(page, asking.address)).toContainText("Continue? [Y/n]");
      expect(resizes()).toBe(0);
      const pressed = asking.keys().length;
      await strip.getByRole("button", { name: "Escape" }).click();
      await expect.poll(() => asking.keys().slice(pressed), { timeout: 10_000 }).toEqual(["\u001B"]);
      asking.typeInTerminal("enter");
      await expect(strip).toHaveCount(0, { timeout: 15_000 });
      await atRest(page);
      expect(resizes()).toBe(0);
    });

    test("with history above the screen the answer leaves the view at the end, still following output", async ({
      page,
    }) => {
      await expectHeldViewAtEnd(page);
    });

    test("the rows an agent draws under its cursor stay above the answer", async ({ page }, info) => {
      await expectFooterRowsShown(page, info);
    });
  });
}

test.describe("desktop 1440, the held view", () => {
  test.use({ ...LAYOUTS[2].use, serviceWorkers: "block" });

  test("shown and removed 50 times with output on each removal, the answer leaves the view at the end", async ({
    page,
  }) => {
    test.setTimeout(240_000);
    await expectAtEndAcrossToggles(page);
  });

  test("drawn with WebGL, the answer leaves the view at the end and the rows under the cursor above it", async ({
    page,
  }, info) => {
    await drawWithWebgl(page);
    const view = await expectFooterRowsShown(page, info);
    await expect(view.locator(".term-grid")).toHaveClass(/\bterm-gpu-active\b/);
  });
});
