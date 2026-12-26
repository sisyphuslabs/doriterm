import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";
import { routeHcSocket } from "./hc-socket.ts";
import { openPhoneTerminal, PHONE } from "./phone-key-bar.ts";

// The service worker reloads the page once it takes control; only pwa.e2e.ts tests it.
test.use({ serviceWorkers: "block", ...PHONE });

/** Every height the terminal's box is laid out at from now on, read back with `terminalHeights`. */
const recordHeights = (terminal: Locator): Promise<void> =>
  terminal.evaluate((element) => {
    const heights = [element.getBoundingClientRect().height];
    Reflect.set(window, "__terminalHeights", heights);
    new ResizeObserver(() => heights.push(element.getBoundingClientRect().height)).observe(element);
  });

const terminalHeights = (page: Page): Promise<number[]> =>
  page.evaluate(() => Reflect.get(window, "__terminalHeights") as number[]);

for (const size of [
  { width: 390, height: 844 },
  { width: 320, height: 700 },
]) {
  /**
   * A phone terminal keeps every row while its host's link is down and once it is back (#2853): what the page says
   * about the link is said in the header's second line, at its height, never in a line of its own and never over the
   * terminal (#2464). Past the host's grace, with the redial refused, that line names why, with nothing to press: the
   * page redials by itself (#2033).
   */
  test(`at ${size.width}x${size.height} a link down past the grace, then back, never takes a row from the terminal`, async ({
    page,
  }) => {
    test.slow();
    const link = await routeHcSocket(page);
    const terminal = await openPhoneTerminal(page, size.width);
    await page.setViewportSize(size);
    await expect(page.locator("header[data-phone-top]")).toHaveCount(1);
    await recordHeights(terminal);

    await link.drop(true);
    const header = page.locator("header[data-phone-top]");
    // The one line says it reconnects; why it has not yet is in its sheet, with nothing to press (#2033).
    const line = header.locator("[data-header-reconnecting]");
    await expect(line).toBeVisible({ timeout: 30_000 });
    const label = line.locator("[data-terminal-line-label]");
    await expect(label).toHaveText(/^Reconnecting/);
    await expect(line).toHaveAttribute("role", "status");
    // The words fit the line whole: none of them is cut behind an ellipsis.
    expect(await label.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await expect(line.locator("[data-terminal-line-action]")).toHaveCount(0);
    // The line is in the header, above the terminal: nothing is drawn over the terminal's rows.
    const lineBox = await line.boundingBox();
    const termBox = await terminal.boundingBox();
    expect((lineBox?.y ?? 0) + (lineBox?.height ?? 0)).toBeLessThanOrEqual((termBox?.y ?? 0) + 0.5);
    expect(await header.evaluate((el) => el.getBoundingClientRect().height)).toBe(60);

    link.restore();
    // Back: nothing says the link is down any more (a full reconnect may leave its note that output may be missing).
    await expect(header.locator("[data-terminal-line]:not([data-terminal-line=history-gap])")).toHaveCount(0, {
      timeout: 30_000,
    });
    await terminal.getByRole("textbox").focus();
    await page.keyboard.type("echo rows-kept-$((1+1))");
    await page.keyboard.press("Enter");
    await expect(terminal).toContainText("rows-kept-2", { timeout: 20_000 });

    const heights = await terminalHeights(page);
    expect(new Set(heights).size, `terminal heights through the reconnect: ${heights.join(", ")}`).toBe(1);
  });
}

/**
 * A sub-second blip says nothing (#2853): the page redials at 250, 500 and 1000 ms and says a lost link only once it has
 * lasted 10 s, so a link back within 0.8 s is found long before any notice is due, during the drop or after it. On this
 * harness's loopback link a drop is a full reattach, whose note that output may be missing is a fact, not a notice about
 * the link; the relay resumes the session instead and never shows it.
 */
/** How long a redialed session may take to attach and echo on a loaded runner: the bound this test gave its echo. */
const REATTACH_BOUND_MS = 20_000;
/** The page clock moves in steps this long, finer than any wait of the redial ladder. */
const CLOCK_STEP_MS = 50;
/** Page time from the link's return to the dial that finds it: the ladder's longest wait inside the first second. */
const REDIAL_WITHIN_MS = 500;

/**
 * Counts the page's hc sockets that are not over yet, as the page itself handles them: a socket is over a task after its
 * close event, by which time the page's own handlers and the retry they arm ran. A refused dial opens before the route
 * closes it, so an open socket is no sign that the host took it: only the route knows that (`link.opened()`).
 */
async function countSockets(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const sockets = { live: 0 };
    Reflect.set(window, "__hcSockets", sockets);
    window.WebSocket = new Proxy(window.WebSocket, {
      construct(target, args: ConstructorParameters<typeof WebSocket>) {
        const socket = Reflect.construct(target, args) as WebSocket;
        if (!String(args[0]).includes("/v1/hc")) return socket;
        sockets.live += 1;
        socket.addEventListener("close", () => {
          const after = new MessageChannel();
          after.port1.addEventListener("message", () => void (sockets.live -= 1), { once: true });
          after.port1.start();
          after.port2.postMessage(null);
        });
        return socket;
      },
    });
  });
}

/** Whether every hc socket the page opened has closed and been handled, so its next retry is armed. */
const socketsOver = (page: Page): Promise<boolean> =>
  page.evaluate(() => (Reflect.get(window, "__hcSockets") as { readonly live: number }).live === 0);

/**
 * Runs the paused page clock `ms`, a step at a time, each step only once the page has handled every dial it made, as
 * an idle machine would have by then. `runFor` alone moves page time at once while a refusal still crosses the real
 * socket, so on a loaded runner the page arms its next retry after the clock already stopped, and never redials.
 */
async function runSettled(page: Page, ms: number, until: () => boolean = () => false): Promise<number> {
  let ran = 0;
  while (ran < ms && !until()) {
    // oxlint-disable-next-line no-await-in-loop -- each step waits on the dials the step before it fired
    await expect.poll(async () => until() || (await socketsOver(page)), { timeout: REATTACH_BOUND_MS }).toBe(true);
    if (until()) break;
    // oxlint-disable-next-line no-await-in-loop -- page time moves only after the page caught up
    await page.clock.runFor(CLOCK_STEP_MS);
    ran += CLOCK_STEP_MS;
  }
  return ran;
}

test("a 0.8 s blip on a phone terminal shows no notice at any frame, during or after", async ({ page }) => {
  test.slow();
  await page.clock.install();
  const reattached = Promise.withResolvers<void>();
  let dropped = false;
  const link = await routeHcSocket(page, {
    sent(frame) {
      if (dropped && frame.includes('"method":"terminal.attach"')) reattached.resolve();
    },
  });
  await countSockets(page);
  const terminal = await openPhoneTerminal(page);
  await page.evaluate(() => {
    const seen: string[] = [];
    Reflect.set(window, "__linkLines", seen);
    const read = (): void => {
      for (const el of document.querySelectorAll("[data-terminal-line], [data-host-down], [data-header-offline]")) {
        const kind = el.getAttribute("data-terminal-line") ?? "line";
        if (kind !== "history-gap") seen.push(kind);
      }
      for (const el of document.querySelectorAll('[role="status"]'))
        if (/Reconnecting|Offline|Can't reach/.test(el.textContent ?? "")) seen.push(el.textContent ?? "");
    };
    new MutationObserver(read).observe(document.body, { subtree: true, childList: true, characterData: true });
  });
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 10_000);
  dropped = true;
  await link.drop(true);
  // The blip's length is the behavior under test.
  await runSettled(page, 800);
  link.restore();
  // The route now accepts redials; that alone does not mean the page has a session.
  // Drive the ladder to the dial that finds the link, then keep runner latency off the UI clock until the new session
  // sends its attach.
  const openedBeforeReturn = link.opened();
  const redialedAfter = await runSettled(page, REDIAL_WITHIN_MS, () => link.opened() > openedBeforeReturn);
  expect(
    link.opened(),
    `no dial reached the host within ${redialedAfter} ms of page time after the link came back`,
  ).toBeGreaterThan(openedBeforeReturn);
  // The runner's clock, not the paused page's: a page that never re-attaches fails here by name, not at the test timeout.
  let late: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      reattached.promise,
      new Promise<never>((_, reject) => {
        late = setTimeout(
          () =>
            reject(new Error(`the page did not re-send terminal.attach within ${REATTACH_BOUND_MS} ms of the redial`)),
          REATTACH_BOUND_MS,
        );
      }),
    ]);
  } finally {
    clearTimeout(late);
  }
  await page.clock.resume();
  await terminal.getByRole("textbox").focus();
  await page.keyboard.type("echo blip-quiet-$((1+1))");
  await page.keyboard.press("Enter");
  await expect(terminal).toContainText("blip-quiet-2", { timeout: REATTACH_BOUND_MS });
  // Past the gate and the notice's shortest stay: had it been due, it would have shown by now.
  await page.waitForTimeout(2_500);
  expect(await page.evaluate(() => Reflect.get(window, "__linkLines") as string[])).toEqual([]);
});

/** The header line's words open a sheet with the whole explanation, and nothing to press but Done (#2904, #2033). */
test("the reason in the phone header opens a sheet with the whole explanation and no Try again", async ({ page }) => {
  test.slow();
  const link = await routeHcSocket(page);
  await openPhoneTerminal(page);
  await link.drop(true);
  const line = page.locator("header[data-phone-top] [data-header-reconnecting]");
  await expect(line).toBeVisible({ timeout: 30_000 });
  // A screen reader hears the reason with the sheet closed (#2617).
  const heard = page.locator('header[data-phone-top] [data-heard-reason][role="status"]');
  await expect(heard).not.toBeEmpty({ timeout: 30_000 });
  const reason = (await heard.textContent()) ?? "";
  await line.getByRole("button", { name: /details$/ }).click();
  const sheet = page.getByRole("dialog");
  await expect(sheet.locator("[data-terminal-line-detail]")).toContainText(reason);
  await expect(sheet.getByRole("button", { name: "Try again" })).toHaveCount(0);
  await sheet.getByRole("button", { name: "Done" }).click();
  await expect(sheet).toHaveCount(0);
  link.restore();
  await expect(line).toHaveCount(0, { timeout: 30_000 });
});
