import {
  card,
  endAsking,
  expectAtEndAcrossToggles,
  expectBelowOutput,
  expectFooterRowsShown,
  expectHeldViewAtEnd,
  expectP4Card,
  expectPaintedFooterShown,
  openThenAsk,
  output,
} from "./answer-below.ts";
import { atRest } from "./at-rest.ts";
import { expect, test } from "./fixtures.ts";
import { PHONE } from "./phone-key-bar.ts";

// On a phone the answer to a waiting agent sits under its output and over the key bar (Notion mockup P4, #3113, #3165),
// drawn as P4 draws it (#3184), and showing, answering or removing it sends the host no RESIZE: a resize makes the agent
// redraw under the answer, which must still press exactly the option the person chose.
test.use({ ...PHONE, serviceWorkers: "block" });
test.afterEach(endAsking);

// The phone alone sizes the pty for the permission prompt; the question and Codex's approval are read only with their
// lines whole, which a 390 px pty cuts, so a desk sizes those.
for (const fixture of [
  {
    scenario: "permission",
    option: "1",
    key: "1",
    label: "Claude Code's permission",
    desk: false,
    question: /^Do you want to proceed\?$/,
    options: ["1", "2", "3", "4"],
  },
  {
    scenario: "question",
    option: "2",
    key: "2",
    label: "Claude Code's question",
    desk: true,
    question: /Which database should the migration target\?/,
    options: ["1", "2", "3"],
  },
  {
    scenario: "codex",
    option: "2",
    key: "p",
    label: "Codex's command approval",
    desk: true,
    question: /^Would you like to run the following command\?$/,
    options: ["1", "2", "3"],
  },
] as const) {
  test(`${fixture.label}: the P4 card sits under the output, never resizes the pty, and presses option ${fixture.option}`, async ({
    page,
    browser,
  }) => {
    const desk = fixture.desk ? browser : undefined;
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

test("an omo agent waiting on keys: the strip sits under the output, never resizes the pty, and Esc reaches it", async ({
  page,
}) => {
  const strip = page.getByRole("group", { name: "Answer the waiting agent" });
  const { asking, shown, resizes } = await openThenAsk(page, "keys", strip);
  await expectBelowOutput(page, asking.address, shown);
  await expect(output(page, asking.address)).toContainText("Continue? [Y/n]");
  expect(resizes()).toBe(0);
  const pressed = asking.keys().length;
  await strip.getByRole("button", { name: "Escape" }).tap();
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

test("a row the agent paints with only a background stays above the answer, a blank row under it does not", async ({
  page,
}) => {
  await expectPaintedFooterShown(page);
});

test("shown and removed 50 times with output on each removal, the answer leaves the view at the end", async ({
  page,
}) => {
  test.setTimeout(240_000);
  await expectAtEndAcrossToggles(page);
});
