// An agent's question to the person (dt.ask, #5510) as the skill's SDK leaves it in the core's document, answered by a
// press on one of two devices, taken back while its card is up, and pressed while the link is away.
import type { Page } from "@playwright/test";
import { getCoreDoc, setCoreDoc } from "./core-doc.ts";
import { expect, openNewTerminal, test } from "./fixtures.ts";
import { routeHcSocket } from "./hc-socket.ts";
import { secondDevice } from "./second-device.ts";

test.use({ serviceWorkers: "block" });

const DOC = "doriterm.asks";
const ask = (id: string, fields: object = {}) => ({
  key: "release.go",
  id,
  question: "Ship the release now?",
  choices: [{ label: "Ship" }, { label: "Wait", description: "Until Monday" }],
  at: Date.now(),
  ...fields,
});

const put = (...asks: object[]): void => setCoreDoc(DOC, { asks });
const answerOnCore = (): unknown => {
  const doc = Object(getCoreDoc(DOC)) as { asks?: { answer?: { choice?: string } }[] };
  return doc.asks?.[0]?.answer?.choice;
};
const card = (page: Page) => page.locator("[data-ask]");
const choice = (page: Page, label: string) => card(page).getByRole("button", { name: label });
/** Presses until it takes: a press right after a card comes up answers nothing. */
const press = (page: Page, label: string, says: string): Promise<void> =>
  expect(async () => {
    await choice(page, label).click({ timeout: 1_000 });
    await expect(card(page)).toContainText(says, { timeout: 500 });
  }).toPass({ timeout: 30_000 });

test.afterEach(() => setCoreDoc(DOC, null));

test("the card names the asking agent, takes no key from the terminal, and one press answers", async ({ page }) => {
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  const loaded: string[] = [];
  page.on("request", (request) => loaded.push(request.url()));
  await page.keyboard.type("echo be");

  put(ask("r1", { by: { kind: "agent", terminal: (await terminal.getAttribute("data-terminal")) ?? "" } }));
  await expect(card(page)).toBeVisible({ timeout: 15_000 });
  // The card's code came with the question, not with the page.
  expect(loaded.filter((url) => url.includes("person-ask"))).not.toEqual([]);
  await expect(card(page)).toContainText("Agent question");
  // A choice of two lines keeps space between its words and its edge.
  const [edge, words] = await Promise.all([
    choice(page, "Wait").boundingBox(),
    choice(page, "Wait").locator("span", { hasText: "Until Monday" }).first().boundingBox(),
  ]);
  expect((words?.y ?? 0) - (edge?.y ?? 0)).toBeGreaterThanOrEqual(4);

  await page.keyboard.type("fore");
  await expect(terminal).toContainText("echo before");
  expect(answerOnCore()).toBeUndefined();

  await press(page, "Wait", "You answered Wait");
  await expect(card(page)).toHaveText("You answered Wait");
  await expect.poll(answerOnCore).toBe("Wait");
  await page.keyboard.type(" and after");
  await expect(terminal).toContainText("echo before and after");
  await expect(card(page)).toHaveCount(0, { timeout: 15_000 });
});

test("two devices show one question: the first press answers it and the other device is told", async ({
  page,
  browser,
}) => {
  const other = await secondDevice(browser, { width: 390, height: 844 });
  try {
    await Promise.all([page.goto("/"), other.goto("/")]);
    put(ask("r1"));
    await expect(card(page)).toBeVisible({ timeout: 20_000 });
    await expect(card(other)).toBeVisible({ timeout: 20_000 });
    await press(other, "Ship", "You answered Ship");
    await expect(card(other)).toHaveText("You answered Ship");
    await expect(card(page)).toContainText("answered Ship");
    expect(answerOnCore()).toBe("Ship");
  } finally {
    await other.context().close();
  }
});

test("a question taken back while its card is up says so and takes no press, and the one asked again does", async ({
  page,
}) => {
  await page.goto("/");
  put(ask("r1"));
  await expect(card(page)).toBeVisible({ timeout: 20_000 });
  put(ask("r1", { withdrawn: { at: Date.now() } }));
  await expect(card(page)).toHaveText("The question was taken back. Nothing more to answer.");
  await expect(card(page).getByRole("button")).toHaveCount(0);

  put(ask("r2", { question: "Ship it tomorrow?" }));
  await expect(card(page)).toContainText("Ship it tomorrow?", { timeout: 15_000 });
  // The choices are buttons: the keyboard answers as the mouse does.
  await expect(async () => {
    await choice(page, "Ship").press("Enter", { timeout: 1_000 });
    await expect(card(page)).toContainText("You answered Ship", { timeout: 500 });
  }).toPass({ timeout: 30_000 });
  await expect.poll(answerOnCore).toBe("Ship");
});

test("a press while the link is away is not lost silently, and one after it answers", async ({ page }) => {
  const link = await routeHcSocket(page);
  await page.goto("/");
  put(ask("r1"));
  await expect(card(page)).toBeVisible({ timeout: 20_000 });
  await link.drop(true);
  await press(page, "Ship", "did not get through");
  expect(answerOnCore()).toBeUndefined();

  link.restore();
  await expect(async () => {
    await choice(page, "Ship").click({ timeout: 2_000 });
    await expect.poll(answerOnCore, { timeout: 3_000 }).toBe("Ship");
  }).toPass({ timeout: 40_000 });
});

test("text written past the SDK's rules hides no choice, on a phone too", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const long = "long ".repeat(4_000);
  put(
    ask("r1", {
      question: long,
      choices: [{ label: "\u202eYes\u200b" }, { label: long }, { label: "W".repeat(9_000) }, { label: "No" }],
    }),
  );
  await expect(card(page)).toBeVisible({ timeout: 20_000 });
  const box = await card(page).boundingBox();
  expect(box?.x).toBeGreaterThanOrEqual(0);
  expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(390);
  expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(844);
  await expect(card(page).locator("[data-ask-choice]")).toHaveCount(4);
  await press(page, "No", "You answered No");
  await expect.poll(answerOnCore).toBe("No");
});
