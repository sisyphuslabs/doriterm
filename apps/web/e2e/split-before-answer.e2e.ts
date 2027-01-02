// herdr-core answers a start only once its list of terminals is on disk, which a busy disk can take seconds for; the event
// that the terminal runs goes out at once. A split is placed by that event (#5906).
import type { Page } from "@playwright/test";
import { endAgent, startShell } from "./agents.ts";
import { expect, openNewTerminal, test } from "./fixtures.ts";
import { type HcSocket, routeHcSocket } from "./hc-socket.ts";
import { paneOf, seedLayout } from "./layout-doc.ts";
import { MACHINE_NAME } from "./machine.ts";
import { machineRow, STATE_BOUND_MS } from "./machine-switch.ts";
import { endOwnTerminals } from "./own-terminals.ts";

endOwnTerminals();
test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } });

const panes = (page: Page) => page.locator('[role="tabpanel"]:not([hidden]) [data-terminal]');
const splitRight = (page: Page) => page.getByRole("button", { name: "Split right" }).first();
/** Each pane's width in quarters of `whole`. */
const quartersOf = (page: Page, whole: number) =>
  panes(page).evaluateAll((all, px) => all.map((each) => Math.round((4 * each.clientWidth) / px)), whole);
/** The host's answers to every start, held until the returned release. */
const holdStarts = (link: HcSocket): (() => void) => link.holdFromHost('"result":{"address"');

/** One terminal in view with the keyboard, and the number of tabs. */
async function inOneTerminal(page: Page): Promise<number> {
  await page.goto("/");
  await (await openNewTerminal(page)).getByRole("textbox").focus();
  return page.getByRole("tab").count();
}

test("a split shows its pane as soon as its terminal runs, and keys typed before the answer reach it", async ({
  page,
}) => {
  const link = await routeHcSocket(page);
  const tabs = await inOneTerminal(page);
  const answer = holdStarts(link);
  await splitRight(page).click();
  await expect(panes(page)).toHaveCount(2);
  await page.keyboard.type("echo typed-$((40+2))");
  await page.keyboard.press("Enter");
  answer();
  await expect(panes(page).last()).toContainText("typed-42", { timeout: 15_000 });
  await expect(panes(page).first()).not.toContainText("typed-");
  // The answer places nothing again.
  await expect(panes(page)).toHaveCount(2);
  await expect(page.getByRole("tab")).toHaveCount(tabs);
});

test("two splits pressed in a row, neither answered yet, are both in the tab, the second off the first one's pane", async ({
  page,
}) => {
  const link = await routeHcSocket(page);
  const tabs = await inOneTerminal(page);
  const answer = holdStarts(link);
  const whole = (await panes(page).first().boundingBox())?.width ?? 0;
  await splitRight(page).click();
  await splitRight(page).click();
  await expect(panes(page)).toHaveCount(3);
  await expect(page.getByRole("tab")).toHaveCount(tabs);
  answer();
  await expect(panes(page)).toHaveCount(3);
  // Half, a quarter and a quarter, once the panes have moved: the second split took its room from the first one's pane.
  await expect.poll(() => quartersOf(page, whole)).toEqual([2, 1, 1]);
});

test("a split of another computer's terminal is placed by that computer's event", async ({ page }) => {
  const there = startShell("machine", "split-there");
  seedLayout([{ id: "tb-there", root: [{ pane: "p-there", terminal: there }] }], "/tmp", MACHINE_NAME);
  const link = await routeHcSocket(page);
  await page.goto("/");
  await expect(machineRow(page)).toContainText("connected", { timeout: STATE_BOUND_MS });
  const pane = paneOf(page, `${MACHINE_NAME}/${there}`);
  await page
    .getByRole("region", { name: "Spaces" })
    .getByRole("region", { name: MACHINE_NAME, exact: true })
    .getByRole("button", { name: /^tmp\b/ })
    .click();
  await expect(pane).toContainText("$", { timeout: 15_000 });
  await pane.getByRole("textbox").focus();
  const answer = holdStarts(link);
  await splitRight(page).click();
  await expect(panes(page)).toHaveCount(2);
  await expect(panes(page).last()).toHaveAttribute("data-terminal", new RegExp(`^${MACHINE_NAME}/`));
  answer();
  await expect(panes(page).last()).toContainText("$", { timeout: 15_000 });
  await expect(panes(page)).toHaveCount(2);
});

test("a split whose terminal is gone before the start is answered leaves no empty pane", async ({ page }) => {
  const link = await routeHcSocket(page);
  const tabs = await inOneTerminal(page);
  const answer = holdStarts(link);
  await splitRight(page).click();
  await expect(panes(page)).toHaveCount(2);
  const gone = (await panes(page).last().getAttribute("data-terminal")) ?? "";
  endAgent("host", gone);
  await expect(panes(page)).toHaveCount(1, { timeout: 15_000 });
  answer();
  await expect(panes(page)).toHaveCount(1);
  await expect(page.getByRole("tab")).toHaveCount(tabs);
});
