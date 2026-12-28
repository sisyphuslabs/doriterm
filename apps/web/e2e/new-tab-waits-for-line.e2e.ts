import type { Locator, Page } from "@playwright/test";
import { expect, laidOutBox, openNewTerminal, pressNewTab, test } from "./fixtures.ts";
import { type HcSocket, routeHcSocket } from "./hc-socket.ts";
import { openPhoneTerminal, PHONE } from "./phone-key-bar.ts";

// #5085: while this page's line is down nothing that starts a terminal starts one, now or later, whatever the layout was
// doing as the line was cut; each says why, looks off once the drop has lasted, and comes back by itself.
test.use({ serviceWorkers: "block" });

// A browser's host is another computer than its own, so the reason names it.
const WHY = /^Not connected to \S+$/;
const button = (page: Page, name: string): Locator => page.getByRole("button", { name, exact: true });
const said = (page: Page): Locator => page.getByRole("heading", { name: WHY });
const runs = (socket: HcSocket): number =>
  socket.sent().filter((frame) => frame.includes('"method":"terminal.run"')).length;
const layoutCalls = (socket: HcSocket, method: string): readonly string[] =>
  socket.sent().filter((frame) => frame.includes(`"method":"${method}"`) && frame.includes('"name":"herdr-app"'));
const answered = (socket: HcSocket, frame: string): boolean =>
  socket.received().some((each) => each.includes(`{"id":${/"id":(\d+)/.exec(frame)?.[1]},`));

/** The host has answered every read and write of the layout the page asked for, at least one write among them. */
const atRest = (socket: HcSocket) =>
  expect
    .poll(
      () =>
        layoutCalls(socket, "doc.set").length > 0 &&
        ["doc.get", "doc.set"].every((method) => layoutCalls(socket, method).every((frame) => answered(socket, frame))),
    )
    .toBe(true);

/** What the layout is doing as the line is cut: brings it there and returns what lets the held frames go. */
type Moment = (page: Page, socket: HcSocket, addTab: () => Promise<void>) => Promise<() => void>;

const MOMENTS: readonly (readonly [string, Moment])[] = [
  ["with nothing under way", async () => () => undefined],
  [
    "with a layout write that has not reached the core",
    async (_page, socket, addTab) => {
      const before = layoutCalls(socket, "doc.set").length;
      const release = socket.hold("doc.set");
      await addTab();
      await expect.poll(() => layoutCalls(socket, "doc.set").length).toBeGreaterThan(before);
      return () => release();
    },
  ],
  [
    "with a layout write saved and its answer lost",
    async (_page, socket, addTab) => {
      const before = layoutCalls(socket, "doc.set").length;
      const release = socket.holdFromHost((frame: string) =>
        layoutCalls(socket, "doc.set")
          .slice(before)
          .some((write) => frame.includes(`{"id":${/"id":(\d+)/.exec(write)?.[1]},`)),
      );
      await addTab();
      await expect.poll(() => layoutCalls(socket, "doc.set").length).toBeGreaterThan(before);
      return release;
    },
  ],
  [
    "with a layout read under way",
    async (_page, socket) => {
      const before = layoutCalls(socket, "doc.get").length;
      const release = socket.hold("doc.get");
      await socket.drop(false);
      await expect.poll(() => layoutCalls(socket, "doc.get").length).toBeGreaterThan(before);
      return () => release();
    },
  ],
];

/** Down: each says why to a screen reader and on a press, starts nothing, and looks off once the drop has lasted. */
async function waitsFor(page: Page, control: Locator): Promise<void> {
  await expect(control).toHaveAttribute("aria-disabled", "true");
  await expect(control).toHaveAccessibleDescription(WHY);
  // A phone's screen slides in: pressed once it rests.
  await laidOutBox(control);
  // Playwright waits for an enabled control; a person's press reaches one that waits.
  await control.click({ force: true });
  await expect(said(page)).toBeVisible();
  await expect(control).toHaveAttribute("data-disabled", "", { timeout: 5_000 });
}
const waits = (page: Page, controls: readonly Locator[]): Promise<void> =>
  controls.reduce((before, control) => before.then(() => waitsFor(page, control)), Promise.resolve());

const offered = (controls: readonly Locator[]) =>
  Promise.all(
    controls.map((control) => expect(control).not.toHaveAttribute("aria-disabled", "true", { timeout: 20_000 })),
  );

test.describe("on a desktop, a line cut", () => {
  for (const [moment, bring] of MOMENTS)
    test(`${moment} holds New tab, both splits and the inspector, and gives them back`, async ({ page }, testInfo) => {
      const socket = await routeHcSocket(page);
      await page.goto("/");
      await openNewTerminal(page);
      await atRest(socket);
      const newTab = button(page, "New tab");
      const letGo = await bring(page, socket, () => pressNewTab(newTab));
      const before = runs(socket);
      await socket.drop(true);
      const controls = [
        newTab,
        button(page, "Split right"),
        button(page, "Split down"),
        button(page, "Show inspector"),
      ];
      await waits(page, controls);
      await newTab.hover();
      await expect(page.getByText(/New tab: Not connected to \S+$/)).toBeVisible();
      await page.screenshot({ path: testInfo.outputPath("down.png") });
      letGo();
      socket.restore();
      await offered(controls);
      await expect(said(page)).toHaveCount(0);
      expect(runs(socket), "a press made while the line was down starts nothing later either").toBe(before);
      await openNewTerminal(page);
    });
});

test.describe("on a phone, a line cut", () => {
  test.use(PHONE);
  for (const [moment, bring] of MOMENTS)
    test(`${moment} holds New tab and Split pane, and gives them back`, async ({ page }, testInfo) => {
      const socket = await routeHcSocket(page);
      await page.goto("/");
      const newTab = button(page, "New tab");
      const split = button(page, "Split pane");
      const terminal = page.locator("[data-terminal]").first();
      const addTab = async (): Promise<void> => {
        await newTab.click();
        await expect(terminal).toHaveAttribute("data-terminal", /./, { timeout: 15_000 });
        await expect(split).toBeVisible();
      };
      await addTab();
      await atRest(socket);
      await page.goBack();
      const letGo = await bring(page, socket, addTab);
      const before = runs(socket);
      if (!(await split.isVisible())) await page.goForward();
      await expect(split).toBeVisible();
      await socket.drop(true);
      await waits(page, [split]);
      await page.screenshot({ path: testInfo.outputPath("down-terminal.png") });
      await page.goBack();
      await waits(page, [newTab]);
      await page.screenshot({ path: testInfo.outputPath("down-list.png") });
      letGo();
      socket.restore();
      await offered([newTab]);
      await expect(said(page)).toHaveCount(0);
      expect(runs(socket), "a press made while the line was down starts nothing later either").toBe(before);
      await addTab();
    });
});

/** Every change of New tab's two marks, by the page's own clock, pressing it in the turn it starts to wait. */
async function watchNewTab(page: Page, press: boolean): Promise<() => Promise<readonly [string, number][]>> {
  await button(page, "New tab").evaluate((element, pressed) => {
    const seen: [string, number][] = [];
    Reflect.set(window, "newTabSeen", seen);
    let last = "up";
    new MutationObserver(() => {
      const now = element.hasAttribute("data-disabled") ? "off" : element.ariaDisabled === "true" ? "held" : "up";
      if (now === last) return;
      last = now;
      seen.push([now, performance.now()]);
      if (now === "held" && pressed && element instanceof HTMLElement) element.click();
    }).observe(element, { attributes: true });
  }, press);
  return () => page.evaluate(() => Reflect.get(window, "newTabSeen") as [string, number][]);
}

test("a press in the moment the line drops says why at once and starts nothing, and New tab looks off 1.5 s later", async ({
  page,
}) => {
  const socket = await routeHcSocket(page);
  await page.goto("/");
  await openNewTerminal(page);
  await atRest(socket);
  const seen = await watchNewTab(page, true);
  const before = runs(socket);
  await socket.drop(true);
  await expect(said(page)).toBeVisible();
  await expect.poll(async () => (await seen()).map(([mark]) => mark)).toEqual(["held", "off"]);
  const [held, off] = await seen();
  expect((off?.[1] ?? 0) - (held?.[1] ?? 0)).toBeGreaterThanOrEqual(1_400);
  socket.restore();
  await offered([button(page, "New tab")]);
  await expect(said(page)).toHaveCount(0);
  expect(runs(socket)).toBe(before);
});

// Twelve drops in all. The waits between redials start over only on a line that held for 10 s (redial-streak.ts), so more
// than three in a row on one page are no short drops any more.
for (const round of [1, 2, 3, 4])
  test(`three drops that each come back at once never change how New tab looks (${round} of 4)`, async ({ page }) => {
    const socket = await routeHcSocket(page);
    await page.goto("/");
    await openNewTerminal(page);
    await atRest(socket);
    const seen = await watchNewTab(page, false);
    const dropAndReturn = async (): Promise<void> => {
      const before = (await seen()).length;
      await socket.drop(false);
      await expect.poll(async () => (await seen()).length > before && (await seen()).at(-1)?.[0] === "up").toBe(true);
      // A drop within 1.5 s of the return is the same outage (roster/line-wait.ts): each of these is one of its own.
      const back = (await seen()).at(-1)?.[1] ?? 0;
      await page.waitForFunction((since) => performance.now() - since > 1_600, back);
    };
    await dropAndReturn();
    await dropAndReturn();
    await dropAndReturn();
    const marks = await seen();
    expect(marks.map(([mark]) => mark)).toEqual(["held", "up", "held", "up", "held", "up"]);
    for (const drop of [0, 2, 4]) expect((marks[drop + 1]?.[1] ?? 0) - (marks[drop]?.[1] ?? 0)).toBeLessThan(1_500);
  });

/** A person's press on a control that waits; Playwright's own would wait for an enabled one. */
async function refusedPress(control: Locator): Promise<void> {
  await expect(control).toHaveAttribute("aria-disabled", "true");
  await control.click({ force: true });
}

test("typing goes on in the terminal after a press that a waiting control refused; one reached by Tab keeps the keyboard", async ({
  page,
}) => {
  const socket = await routeHcSocket(page);
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  await atRest(socket);
  await terminal.getByRole("textbox").focus();
  await page.keyboard.type("echo whole-$((40");
  await expect(terminal).toContainText("echo whole-$((40");
  await socket.drop(true);
  await refusedPress(button(page, "New tab"));
  await refusedPress(button(page, "Split right"));
  await expect(said(page)).toBeVisible();
  await expect(terminal.getByRole("textbox")).toBeFocused();
  await page.keyboard.type("+2))");
  await page.keyboard.press("Enter");
  socket.restore();
  await expect(terminal).toContainText("whole-42", { timeout: 20_000 });
  await socket.drop(true);
  const newTab = button(page, "New tab");
  await expect(newTab).toHaveAttribute("aria-disabled", "true");
  await newTab.focus();
  await page.keyboard.press("Enter");
  await expect(said(page)).toBeVisible();
  await expect(newTab).toBeFocused();
  socket.restore();
});

test.describe("on a phone with its keyboard up", () => {
  test.use(PHONE);
  test("a press that Split pane refuses leaves the keyboard up and the typing whole", async ({ page }) => {
    const socket = await routeHcSocket(page);
    const terminal = await openPhoneTerminal(page);
    await expect(terminal.getByRole("textbox")).toBeFocused();
    await page.keyboard.type("echo one-");
    await expect(terminal).toContainText("echo one-");
    await socket.drop(true);
    const split = button(page, "Split pane");
    await refusedPress(split);
    await expect(said(page)).toBeVisible();
    await expect(terminal.getByRole("textbox")).toBeFocused();
    socket.restore();
  });
});
