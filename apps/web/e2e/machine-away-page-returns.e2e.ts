import type { Page } from "@playwright/test";
import { agentRow, endAgent, startIdleShell } from "./agents.ts";
import { lastKeyAnswered, noteAnswers } from "./answered-keys.ts";
import { expect, test } from "./fixtures.ts";
import { routeHcSocket } from "./hc-socket.ts";
import { MACHINE_NAME } from "./machine.ts";
import { machineState, OFFLINE_BOUND_MS, reconnect, STATE_BOUND_MS, switchTo } from "./machine-switch.ts";

// #5286: a terminal on another machine is attached again while that machine is away: after the page's own line came back,
// or because its viewer had died. The core refuses that attach. The terminal then waits for its machine with the picture it
// had, and never ends on "This terminal didn't open", which stood until somebody pressed "Try again" (#5358).
test.use({ serviceWorkers: "block" });
test.setTimeout(150_000);

/** As long as the machine is away, the page says so. */
const away = (page: Page) => page.getByText(new RegExp(`Reconnecting to ${MACHINE_NAME}|${MACHINE_NAME} is offline`));
const unopened = (page: Page) => page.getByText("This terminal didn't open");

for (const [size, viewport] of [
  ["a desktop", null],
  ["a phone's size", { width: 390, height: 844 }],
] as const) {
  test(`the page's line comes back before the machine does, at ${size}: the terminal says that its machine is away, and works again by itself`, async ({
    page,
  }) => {
    if (viewport !== null) await page.setViewportSize(viewport);
    await noteAnswers(page);
    const socket = await routeHcSocket(page);
    const id = startIdleShell("machine", "fin");
    const terminal = page.locator(`[data-terminal="${MACHINE_NAME}/${id}"]`);
    try {
      await page.goto("/");
      await agentRow(page, "fin", true).click({ timeout: 40_000 });
      await expect(terminal).toContainText("$", { timeout: 15_000 });
      await terminal.getByRole("textbox").focus();
      await page.keyboard.type("echo before-$((40+2))");
      await page.keyboard.press("Enter");
      await expect(terminal).toContainText("before-42", { timeout: 15_000 });
      // The page's question behind the Enter is answered: with that key in doubt nothing typed later would be sent.
      await lastKeyAnswered(page);

      switchTo("drop");
      await expect.poll(machineState, { timeout: 15_000 }).toBe("unreachable");
      await socket.drop(true);
      await expect.poll(socket.refused, { timeout: 15_000 }).toBeGreaterThan(0);
      const attaches = (): number => socket.sent().filter((frame) => frame.includes("terminal.attach")).length;
      const before = attaches();
      socket.restore();
      await page.evaluate(() => window.dispatchEvent(new Event("online")));
      await expect.poll(attaches, { timeout: 30_000 }).toBeGreaterThan(before);
      await expect(terminal).toContainText("before-42");
      await expect(away(page).first()).toBeVisible({ timeout: OFFLINE_BOUND_MS });
      await expect(unopened(page)).toHaveCount(0);

      reconnect();
      await expect.poll(machineState, { timeout: STATE_BOUND_MS }).toBe("connected");
      await terminal.getByRole("textbox").focus();
      await page.keyboard.type("echo after-$((40+2))");
      await page.keyboard.press("Enter");
      await expect(terminal).toContainText("after-42", { timeout: 20_000 });
      await expect(unopened(page)).toHaveCount(0);
    } finally {
      reconnect();
      endAgent("machine", id);
    }
  });
}

test("a command that has run as its machine goes away is in no doubt, and typing goes on once it is back (#5539)", async ({
  page,
}) => {
  await noteAnswers(page);
  const id = startIdleShell("machine", "ran");
  const terminal = page.locator(`[data-terminal="${MACHINE_NAME}/${id}"]`);
  try {
    await page.goto("/");
    await agentRow(page, "ran", true).click({ timeout: 40_000 });
    await expect(terminal).toContainText("$", { timeout: 15_000 });
    await terminal.getByRole("textbox").focus();
    await page.keyboard.type("echo before-$((40+2))");
    await page.keyboard.press("Enter");
    await expect(terminal).toContainText("before-42", { timeout: 15_000 });
    // What was printed is no proof that the Enter arrived: its answer is. That the page asks for it at once, and not up to
    // a second later, session-input.test.ts holds with a clock of its own.
    await lastKeyAnswered(page);
    switchTo("drop");
    await expect(away(page).first()).toBeVisible({ timeout: OFFLINE_BOUND_MS });
    await expect(page.locator("[data-held-input]")).toHaveCount(0);

    reconnect();
    await expect.poll(machineState, { timeout: STATE_BOUND_MS }).toBe("connected");
    await expect(away(page)).toHaveCount(0, { timeout: OFFLINE_BOUND_MS });
    await expect(page.locator("[data-held-input]")).toHaveCount(0);
    await terminal.getByRole("textbox").focus();
    await page.keyboard.type("echo after-$((40+2))");
    await page.keyboard.press("Enter");
    await expect(terminal).toContainText("after-42", { timeout: 20_000 });
  } finally {
    reconnect();
    endAgent("machine", id);
  }
});
