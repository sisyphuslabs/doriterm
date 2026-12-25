import type { Locator, Page } from "@playwright/test";
import { expect, openNewTerminal, test } from "./fixtures.ts";
import { type HcSocket, routeHcSocket } from "./hc-socket.ts";
import { keyArrived } from "./key-arrived.ts";
import { openPhoneTerminal, PHONE } from "./phone-key-bar.ts";
import { leaveEndAsReader } from "./reader-scroll.ts";

// #5286: once a key was not sent, or may not have arrived, a terminal's input is held until the person says "Type on".
test.use({ serviceWorkers: "block" });
test.setTimeout(90_000);

const notice = (page: Page): Locator => page.locator("[data-held-input]");
const typeOn = (page: Page): Locator => notice(page).getByRole("button", { name: "Type on", exact: true });
const interrupts = (page: Page): Locator => notice(page).getByRole("button", { name: "Send Ctrl+C, then type on" });
const reconnecting = (page: Page): Locator => page.getByRole("status").filter({ hasText: "Reconnecting" });

async function back(page: Page, socket: HcSocket): Promise<void> {
  const opened = socket.opened();
  socket.restore();
  await expect.poll(socket.opened, { timeout: 20_000 }).toBeGreaterThan(opened);
  await expect(reconnecting(page)).toHaveCount(0, { timeout: 20_000 });
}

/** A shell with `begun` at its prompt, the line gone, and "x" typed into the break and not sent. */
async function heldWith(
  page: Page,
  begun: string,
  command = "",
  shows = "ready",
): Promise<{ terminal: Locator; socket: HcSocket }> {
  const socket = await routeHcSocket(page);
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  await terminal.getByRole("textbox").focus();
  if (command !== "") {
    await page.keyboard.type(command);
    await page.keyboard.press("Enter");
    await expect(terminal).toContainText(shows, { timeout: 20_000 });
  }
  if (begun !== "") await keyArrived(socket, begun, () => page.keyboard.type(begun));
  await socket.drop(true);
  await expect(reconnecting(page)).toBeVisible({ timeout: 20_000 });
  await page.keyboard.type("x");
  await expect(notice(page)).toBeVisible({ timeout: 20_000 });
  return { terminal, socket };
}

test("says it while the line is away and after, and sends nothing until Type on, whatever is pressed", async ({
  page,
}) => {
  const { terminal, socket } = await heldWith(page, "echo begun-");
  await expect(notice(page)).toContainText(
    "Not sent: your last typing (the connection was away for more than 10 seconds)",
  );
  await expect(notice(page)).toContainText("The start of your line did arrive. Check it before you type on.");
  await expect(notice(page)).toContainText("While connected, Ctrl+C is still sent.");
  // Sent with the next line in one instant, a shell can miss it: it works once the connection is back, in the place it has.
  await expect(interrupts(page)).toBeDisabled();
  const placed = await typeOn(page).boundingBox();
  await back(page, socket);
  await expect(interrupts(page)).toBeEnabled();
  expect(await typeOn(page).boundingBox(), "no button moves under a finger on its way").toEqual(placed);
  // Escape comes last: with Tab behind it, it is the way out of the terminal.
  for (const key of ["Enter", "Space", "Tab", "Shift+Tab", "y", "Enter", "Space", "Escape"])
    // oxlint-disable-next-line no-await-in-loop -- keys are pressed one after another
    await page.keyboard.press(key);
  await expect(terminal.getByRole("textbox"), "the notice never takes the keyboard").toBeFocused();
  await expect(notice(page)).toBeVisible();
  await typeOn(page).click();
  await expect(notice(page)).toHaveCount(0);
  await expect(terminal.getByRole("textbox")).toBeFocused();
  await page.keyboard.type("$((40+2))");
  await page.keyboard.press("Enter");
  // The first word the shell runs is the half line and what came after the answer: nothing pressed before is in it.
  await expect(terminal).toContainText("begun-42", { timeout: 15_000 });
});

test("F8 answers from the keyboard, and the program gets neither its press, its repeats nor its release", async ({
  page,
}) => {
  // The kitty protocol with every event reported: a release that reached the program would show as well.
  const { terminal, socket } = await heldWith(
    page,
    "",
    "printf '\\033[>11u'; stty -icanon -echo min 1 time 0; echo rea''dy; cat -v",
  );
  await back(page, socket);
  await page.keyboard.down("F8");
  await page.keyboard.down("F8");
  await page.keyboard.up("F8");
  await expect(notice(page)).toHaveCount(0);
  await page.keyboard.type("z");
  await page.keyboard.press("Enter");
  await expect(terminal).toContainText("122", { timeout: 15_000 });
  await expect(terminal).not.toContainText("[19");
});

test("Ctrl+C stops the program while input stays held; after it nothing is half-typed", async ({ page }) => {
  const { terminal, socket } = await heldWith(page, "", "echo rea''dy; sleep 300; echo over-$((40+2))");
  await page.keyboard.press("Control+c");
  await back(page, socket);
  await expect(terminal, "pressed while the line was away it is not kept").not.toContainText("^C");
  await page.keyboard.press("Control+c");
  await expect(terminal).toContainText("^C", { timeout: 15_000 });
  await expect(notice(page)).toBeVisible();
  await expect(notice(page).getByRole("button")).toHaveCount(1);
  await page.keyboard.type("echo no");
  await expect(terminal).not.toContainText("echo no");
});

test("the start of a line goes away with Send Ctrl+C, then type on", async ({ page }) => {
  const { terminal, socket } = await heldWith(page, "printf %s ");
  await back(page, socket);
  await interrupts(page).click();
  await expect(notice(page)).toHaveCount(0);
  await page.keyboard.type("echo new-$((40+2))");
  await page.keyboard.press("Enter");
  await expect(terminal).toContainText("new-42", { timeout: 15_000 });
  await expect(terminal).not.toContainText("printf %s echo");
});

test("a press that began while the second button was grey sends nothing as the line returns", async ({ page }) => {
  const { terminal, socket } = await heldWith(page, "printf %s ");
  const button = interrupts(page);
  await expect(button).toBeDisabled();
  await expect(button).toHaveAccessibleDescription("While connected, Ctrl+C is still sent.");
  await button.click({ force: true });
  await button.evaluate((element) => element.focus());
  await expect(terminal.getByRole("textbox")).toBeFocused();
  await button.hover({ force: true });
  await page.mouse.down();
  await back(page, socket);
  await expect(button).toBeEnabled();
  await page.mouse.up();
  await expect(notice(page)).toBeVisible();
  // A mouse is let off by the browser. A finger's tap is decided where it lifts, and leaves this click without a press.
  await button.dispatchEvent("click", { detail: 1 });
  await expect(notice(page)).toBeVisible();
  // Now that it is live, a press of its own counts.
  await button.click();
  await expect(notice(page)).toHaveCount(0);
  await expect(terminal).toContainText("^C");
});

test("while a connection still has to prove itself, the second button is grey: Ctrl+C would not go out", async ({
  page,
}) => {
  const { socket } = await heldWith(page, "printf %s ");
  await back(page, socket);
  const button = interrupts(page);
  await expect(button).toBeEnabled();
  const answer = socket.hold("terminal.list");
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(button).toBeDisabled();
  answer();
  await expect(button).toBeEnabled();
  await button.click();
  await expect(notice(page)).toHaveCount(0);
});

test("in bash the next line does not become part of the half line", async ({ page }) => {
  const { terminal, socket } = await heldWith(page, "printf %s ", "PS1='b> ' bash --norc --noprofile -i", "b>");
  // While the line is away it cannot be pressed: sent in one instant with the next line, bash can miss a Ctrl+C.
  await expect(interrupts(page)).toBeDisabled();
  await back(page, socket);
  await interrupts(page).click();
  await page.keyboard.type("echo new-$((40+2))");
  await page.keyboard.press("Enter");
  await expect(terminal).toContainText("new-42", { timeout: 15_000 });
  await expect(terminal).not.toContainText("echonew");
});

test("copy with Ctrl+C on a selection stays copy and sends nothing", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const { terminal, socket } = await heldWith(page, "", "echo rea''dy; sleep 300");
  await back(page, socket);
  await terminal
    .getByText("ready")
    .last()
    .dblclick({ position: { x: 8, y: 6 } });
  await page.keyboard.press("Control+c");
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain("ready");
  await expect(terminal).not.toContainText("^C");
  await expect(notice(page)).toBeVisible();
});

test("each key that is not sent moves the sign", async ({ page }) => {
  await heldWith(page, "");
  const sign = page.locator("[data-held-beat]");
  const at = await sign.getAttribute("data-held-beat");
  await page.keyboard.type("q");
  await expect(sign).not.toHaveAttribute("data-held-beat", at ?? "");
  await page.keyboard.press("Enter");
  await expect(sign).toHaveAttribute("data-held-beat", at ?? "");
});

/** Whether `inner` lies in `outer` with every edge, to the pixel. */
async function whollyIn(inner: Locator, outer: Locator): Promise<boolean> {
  const [a, b] = [await inner.boundingBox(), await outer.boundingBox()];
  if (a === null || b === null) return false;
  return a.x >= b.x - 1 && a.y >= b.y - 1 && a.x + a.width <= b.x + b.width + 1 && a.y + a.height <= b.y + b.height + 1;
}

for (const surface of ["desktop", "phone"] as const)
  test.describe(surface, () => {
    if (surface === "phone") test.use({ ...PHONE });
    test("the notice is whole in its pane, away and back, at the end and scrolled back", async ({ page }) => {
      await page.clock.install();
      const socket = await routeHcSocket(page);
      if (surface === "desktop") await page.goto("/");
      const terminal = surface === "phone" ? await openPhoneTerminal(page) : await openNewTerminal(page);
      if (surface === "desktop") await terminal.getByRole("textbox").focus();
      const pane = page.locator("[data-terminal-pane]").first();
      await page.keyboard.type("seq -f 'line-%g' 1 200");
      await page.keyboard.press("Enter");
      await expect(terminal).toContainText("line-200", { timeout: 20_000 });
      await page.keyboard.type("git push ");
      await page.clock.runFor(2_000);
      await socket.drop(true);
      await page.keyboard.type("x");
      await page.clock.runFor(10_500);
      await expect(notice(page), "at once, the line still away").toBeVisible();
      expect(await whollyIn(notice(page), pane)).toBe(true);
      expect(await whollyIn(typeOn(page), notice(page))).toBe(true);
      socket.restore();
      await page.clock.runFor(20_000);
      await expect(reconnecting(page)).toHaveCount(0, { timeout: 20_000 });
      await expect.poll(() => whollyIn(notice(page), pane)).toBe(true);
      await leaveEndAsReader(terminal);
      await expect(notice(page)).toBeVisible();
      await expect.poll(() => whollyIn(notice(page), pane)).toBe(true);
      if (surface === "phone") {
        const boxes = await notice(page)
          .getByRole("button")
          .evaluateAll((buttons) => buttons.map((button) => button.getBoundingClientRect()))
          .then((all) => all.map(({ width, height }) => ({ width, height })));
        expect(boxes).toHaveLength(2);
        for (const { width, height } of boxes) expect([height >= 44, width > 300]).toEqual([true, true]);
        await expect(notice(page).getByText("F8")).toBeHidden();
      }
      await typeOn(page).click();
      await expect(notice(page)).toHaveCount(0);
    });
  });

test.describe("phone", () => {
  test.use({ ...PHONE });
  test("the notice stays whole in its pane in every frame, also as its words grow", async ({ page }) => {
    const socket = await routeHcSocket(page);
    const terminal = await openPhoneTerminal(page);
    await page.keyboard.type("seq -f 'line-%g' 1 200");
    await page.keyboard.press("Enter");
    await expect(terminal).toContainText("line-200", { timeout: 20_000 });
    // Keys the core has not answered for are in doubt at once, and 10 s later the notice says so in one line more.
    socket.hold("server.status");
    await page.keyboard.type("git push ");
    await expect(terminal).toContainText("git push");
    await socket.drop(true);
    await expect(notice(page)).toContainText("Typed input may not have arrived");
    await expect(notice(page)).not.toContainText("more than 10 seconds");
    await page.evaluate(() => {
      const outside: number[] = [];
      Reflect.set(window, "outside", outside);
      const look = (): void => {
        const pane = document.querySelector("[data-terminal-pane]")?.getBoundingClientRect();
        const box = document.querySelector("[data-held-input]")?.getBoundingClientRect();
        if (pane !== undefined && box !== undefined && (box.bottom > pane.bottom + 1 || box.top < pane.top - 1))
          outside.push(Math.round(box.bottom - pane.bottom));
        requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    });
    await expect(notice(page)).toContainText("more than 10 seconds", { timeout: 20_000 });
    await page.evaluate(
      () =>
        new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(resolve))),
        ),
    );
    expect(await page.evaluate(() => Reflect.get(window, "outside")), "pixels past the pane's end").toEqual([]);
  });
});

const interruptSays = (page: Page): Locator => notice(page).locator("[data-interrupt]");

for (const [surface, width] of [
  ["desktop", null],
  ["phone", 390],
  ["narrow phone", 320],
] as const)
  test.describe(`Send Ctrl+C on a ${surface}`, () => {
    if (width !== null) test.use({ ...PHONE });
    test("a press before the host can take it shows that it waits, then that it was not sent; nothing moves, and it goes out once", async ({
      page,
    }) => {
      const socket = await routeHcSocket(page);
      if (width === null) await page.goto("/");
      const terminal = width === null ? await openNewTerminal(page) : await openPhoneTerminal(page, width);
      if (width !== null) expect(await page.evaluate(() => window.innerWidth)).toBe(width);
      await terminal.getByRole("textbox").focus();
      await keyArrived(socket, "printf %s ", () => page.keyboard.type("printf %s "));
      await socket.drop(true);
      await expect(reconnecting(page)).toBeVisible({ timeout: 20_000 });
      await page.keyboard.type("x");
      await expect(notice(page)).toBeVisible({ timeout: 20_000 });
      // The host's clock is asked for as the connection returns; until the answer nothing typed goes out.
      const answer = socket.hold("doc.get");
      await back(page, socket);
      const button = interrupts(page);
      await expect(button).toBeEnabled({ timeout: 20_000 });
      const places = async (): Promise<unknown> => [
        await notice(page).boundingBox(),
        await typeOn(page).boundingBox(),
        await button.boundingBox(),
      ];
      const before = await places();
      await button.click();
      await expect(interruptSays(page)).toHaveAttribute("data-interrupt", "waiting");
      await expect(button).toHaveAccessibleDescription("Ctrl+C is waiting to be sent.");
      expect(await places()).toEqual(before);
      await expect(interruptSays(page)).toHaveAttribute("data-interrupt", "not sent", { timeout: 15_000 });
      await expect(button).toHaveAccessibleDescription("Ctrl+C was not sent. You can try again.");
      expect(await places()).toEqual(before);
      await button.click();
      await button.click();
      await expect(interruptSays(page)).toHaveAttribute("data-interrupt", "waiting");
      answer();
      await expect(notice(page)).toHaveCount(0);
      await expect(terminal).toContainText("^C", { timeout: 15_000 });
      await page.keyboard.type("echo new-$((40+2))");
      await page.keyboard.press("Enter");
      await expect(terminal).toContainText("new-42", { timeout: 15_000 });
      expect((await terminal.textContent())?.split("^C").length, "sent once").toBe(2);
    });
  });
