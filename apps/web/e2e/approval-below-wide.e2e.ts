import { card, endAsking, expectBelowOutput, expectP4Card, openThenAsk, output } from "./answer-below.ts";
import { atRest } from "./at-rest.ts";
import { expect, test } from "./fixtures.ts";

// On an iPad and on a desktop the answer to a waiting agent sits under the output too, never over it (mockup P4, the
// rule "no overlay on the terminal", #3184), held as a phone holds it: no RESIZE as it appears, is answered or goes.
// Codex's long option rows are read only whole; an 820 px pane's pty cuts them, so a desk sizes the pty there, as on a
// phone (approval-below.e2e.ts).
const LAYOUTS = [
  {
    name: "iPad portrait 820",
    narrow: true,
    use: { viewport: { width: 820, height: 1180 }, hasTouch: true, isMobile: true },
  },
  {
    name: "iPad landscape 1194x834",
    narrow: false,
    use: { viewport: { width: 1194, height: 834 }, hasTouch: true, isMobile: true },
  },
  {
    name: "desktop 1440",
    narrow: false,
    use: { viewport: { width: 1440, height: 900 }, hasTouch: false, isMobile: false },
  },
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
        browser,
      }) => {
        const desk = layout.narrow && fixture.scenario === "codex" ? browser : undefined;
        const { asking, shown, resizes } = await openThenAsk(page, fixture.scenario, card(page), desk);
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
      await strip.getByRole("button", { name: "Enter" }).click();
      await expect.poll(() => asking.keys().slice(pressed), { timeout: 10_000 }).toEqual(["\r"]);
      await expect(strip).toHaveCount(0, { timeout: 15_000 });
      await atRest(page);
      expect(resizes()).toBe(0);
    });
  });
}
