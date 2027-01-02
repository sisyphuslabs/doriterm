import type { Locator, Page } from "@playwright/test";
import { APART_MS, SETTLE_MS } from "../src/remembered/saver.ts";
import { endAgent } from "./agents.ts";
import { expect, openNewTerminal, test } from "./fixtures.ts";
import { routeHcSocket } from "./hc-socket.ts";
import { MACHINE_NAME } from "./machine.ts";
import {
  hcOn,
  machineRow,
  machineState,
  OFFLINE_TEST_TIMEOUT_MS,
  reconnect,
  STATE_BOUND_MS,
  switchOn,
  switchTo,
} from "./machine-switch.ts";

// #3232: a reload draws the workspace this device last showed while its first connection is still opening, and the live
// terminal takes its place without an empty frame between them.
test.use({ serviceWorkers: "block" });

const opened: string[] = [];
test.afterEach(() => {
  for (const address of opened.splice(0)) endAgent("host", address);
});

interface Kept {
  readonly name: string;
  readonly shownAt: number;
}

/** What the page's screen cache lists: the names and times of its sealed records. */
const kept = (page: Page): Promise<Kept[]> =>
  page.evaluate(async () => {
    const known = await indexedDB.databases();
    if (!known.some(({ name }) => name === "doriface-screens")) return [];
    // oxlint-disable-next-line unicorn/consistent-function-scoping -- runs in the page, which has only this function
    const settled = <T>(request: IDBRequest<T>): Promise<T> =>
      new Promise((resolve, reject) => {
        request.addEventListener("success", () => resolve(request.result));
        request.addEventListener("error", () => reject(request.error ?? new Error("IndexedDB request failed")));
      });
    const db = await settled(indexedDB.open("doriface-screens"));
    const entries: Kept[] = await settled(db.transaction("entries").objectStore("entries").getAll());
    db.close();
    return entries;
  });

/** Waits until both the terminal's screen and the workspace are kept and no save of either is still to come (`Saver`). */
async function keptInFull(page: Page, address: string): Promise<void> {
  await expect
    .poll(
      async () => {
        const entries = await kept(page);
        const now = await page.evaluate(() => Date.now());
        const age = (found: Kept | undefined): number => (found === undefined ? 0 : now - found.shownAt);
        const screen = entries.find(({ name }) => JSON.parse(name)[1] === address);
        const workspace = entries.find(({ name }) => JSON.parse(name).length === 1);
        return age(screen) > APART_MS + SETTLE_MS && age(workspace) > 2 * SETTLE_MS;
      },
      { timeout: 30_000 },
    )
    .toBe(true);
}

/** Prints `text` without the command line holding it, so the text on screen is the program's output. */
async function print(page: Page, terminal: Locator, text: string): Promise<void> {
  await page.keyboard.type(`printf '\\033[31m%s-%s\\033[0m\\n' ${text} printed\n`);
  await expect(terminal).toContainText(`${text}-printed`);
}

/** Counts, every animation frame from now on, the frames whose terminal screen lacks `text`. */
const watchFor = (terminal: Locator, text: string): Promise<void> =>
  terminal.evaluate((element, wanted) => {
    const seen = { frames: 0, without: 0 };
    Reflect.set(globalThis, "__seen", seen);
    const look = (): void => {
      seen.frames += 1;
      if (!element.isConnected || !(element.textContent ?? "").includes(wanted)) seen.without += 1;
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  }, text);

test("a reload shows the last screen before the link opens, and the live one replaces it in place", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const socket = await routeHcSocket(page);
  await page.goto("/");
  const address = (await (await openNewTerminal(page)).getAttribute("data-terminal")) ?? "";
  opened.push(address);
  const terminal = page.locator(`[data-terminal="${address}"]`);
  await print(page, terminal, "before");
  await keptInFull(page, address);

  await socket.drop(true);
  await page.reload();
  const loaded = Date.now();
  await expect(terminal).toContainText("before-printed", { timeout: 10_000 });
  await expect(page.getByText("Connecting to your host")).toHaveCount(0);
  await expect(page.getByText(/Reconnecting/)).toHaveCount(0);
  // The link is said to be gone once it has been for ten seconds, and the workspace stays.
  await expect(page.getByText(/Reconnecting/).first()).toBeVisible({ timeout: 20_000 });
  expect(Date.now() - loaded).toBeGreaterThan(9_000);

  await watchFor(terminal, "before-printed");
  socket.restore();
  await expect(terminal).toHaveAttribute("data-size-control", /on|off/, { timeout: 30_000 });
  await terminal.click();
  await print(page, terminal, "after");
  const seen: { frames: number; without: number } = await page.evaluate(() => Reflect.get(globalThis, "__seen"));
  expect(seen.frames).toBeGreaterThan(5);
  expect(seen.without).toBe(0);
  // What was kept is gone, not doubled above the live screen.
  const text = (await terminal.textContent()) ?? "";
  expect(text.split("before-printed")).toHaveLength(2);
});

test("a terminal that ended is kept no longer", async ({ page }) => {
  await page.goto("/");
  const address = (await (await openNewTerminal(page)).getAttribute("data-terminal")) ?? "";
  opened.push(address);
  await print(page, page.locator(`[data-terminal="${address}"]`), "secret");
  await keptInFull(page, address);
  opened.length = 0;
  endAgent("host", address);
  await expect
    .poll(async () => (await kept(page)).filter(({ name }) => JSON.parse(name)[1] === address).length, {
      timeout: 20_000,
    })
    .toBe(0);
});

test("a terminal whose machine is away at the reload keeps its last screen, and goes live once it is back", async ({
  page,
}) => {
  test.setTimeout(OFFLINE_TEST_TIMEOUT_MS);
  const socket = await routeHcSocket(page);
  const shell = ["env", "PS1=away$ ", "bash", "--norc", "--noprofile", "-i"];
  const { address }: { address: string } = JSON.parse(hcOn("machine", ["run", "--bg", "--", ...shell]));
  const shown = `${MACHINE_NAME}/${address}`;
  const terminal = page.locator(`[data-terminal="${shown}"]`);
  try {
    await page.goto(`/?t=${encodeURIComponent(shown)}`);
    await expect(terminal).toContainText("away$", { timeout: 30_000 });
    await terminal.click();
    await print(page, terminal, "before");
    await keptInFull(page, shown);

    await socket.drop(true);
    switchTo("drop");
    await expect.poll(machineState, { timeout: STATE_BOUND_MS }).toBe("unreachable");
    await page.reload();
    await expect(terminal).toContainText("before-printed", { timeout: 10_000 });
    await watchFor(terminal, "before-printed");
    socket.restore();
    // The live list has come, and the core refuses this attach: its machine is being dialled again.
    await expect(machineRow(page)).toContainText("reconnecting", { timeout: 30_000 });
    await expect(page.getByText(/can't be reached right now|is unreachable/)).toHaveCount(0);
    await expect(terminal).toContainText("before-printed");

    switchOn();
    await expect(terminal).toHaveAttribute("data-size-control", /on|off/, { timeout: 60_000 });
    await terminal.click();
    await print(page, terminal, "after");
    const seen: { frames: number; without: number } = await page.evaluate(() => Reflect.get(globalThis, "__seen"));
    expect(seen.without).toBe(0);
  } finally {
    reconnect();
    endAgent("machine", address);
  }
});
