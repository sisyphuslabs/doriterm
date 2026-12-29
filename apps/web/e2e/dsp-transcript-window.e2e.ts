import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { Locator, Page } from "@playwright/test";
import { expect, openNewTerminal, test } from "./fixtures.ts";
import { openPhoneTerminal, PHONE } from "./phone-key-bar.ts";

// A long transcript follows new output while it is at its end, and offers a button back to the end while it is not.
test.use({ serviceWorkers: "block" });

const SETTING = "doriface.terminal.native-surfaces";
const HELLO = `printf '\\033_dsp;q;{"q":"hello","v":[1],"app":"omo"}\\033\\\\\\033[c'`;
const WAIT_FOR = `wait_for() { while IFS= read -rsn1 c; do [ "$c" = "$1" ] && return; done; }`;
const TURNS = 200;

const frame = (seq: number, ops: readonly unknown[]): string =>
  `printf '\\033_dsp;f;%s\\033\\\\' '${JSON.stringify({ sf: "s1", s: seq, ops })}'`;

/** Three rows: a prompt, a run of one tool call, and a reply whose height differs from turn to turn. */
const turn = (n: number) => ({
  id: `main/${n}`,
  k: "turn",
  p: { collapsed: true },
  c: [
    {
      id: `u${n}`,
      k: "col",
      p: { chatPart: "prompt" },
      c: [{ id: `u${n}/t`, k: "text", p: { text: `question ${n}.` } }],
    },
    {
      id: `t${n}`,
      k: "tool",
      p: { name: "read", title: `tool ${n}.`, status: "done" },
      c: Array.from({ length: 12 }, (_, line) => ({ id: `t${n}/${line}`, k: "text", p: { text: `line ${line}` } })),
    },
    {
      id: `a${n}`,
      k: "col",
      p: { chatPart: "reply" },
      c: Array.from({ length: 1 + (n % 7) }, (_, part) => ({
        id: `a${n}/${part}`,
        k: "md",
        p: { text: `answer ${n}. part ${part}` },
      })),
    },
  ],
});

const TURN_FRAMES = Array.from({ length: TURNS / 10 }, (_, batch) =>
  frame(
    batch + 2,
    Array.from({ length: 10 }, (__, at) => {
      const made = turn(batch * 10 + at + 1);
      return ["add", made.id, "main", null, made];
    }),
  ),
);

const SCRIPT = [
  "stty -echo -icanon min 1",
  WAIT_FOR,
  HELLO,
  `printf '\\033_dsp;o;{"id":"s1","mode":"inline","title":"omo","role":"omo.session"}\\033\\\\'`,
  frame(1, [["add", "main", "s1", null, { id: "main", k: "col", c: [] }]]),
  ...TURN_FRAMES,
  "wait_for K",
  frame(100, [["add", "main/201", "main", null, turn(201)]]),
  "wait_for K",
  frame(101, [["text", "a201/0", "append", "\n\nstreamed".repeat(40)]]),
  frame(102, [["text", "a201/0", "append", "\n\nstream end"]]),
  "wait_for K",
  frame(103, [
    [
      "add",
      "dock",
      "s1",
      null,
      {
        id: "dock",
        k: "col",
        c: ["one", "two", "three"].map((text) => ({ id: `dock/${text}`, k: "text", p: { text: `dock ${text}` } })),
      },
    ],
  ]),
  "wait_for Z",
];

function script(): string {
  const path = test.info().outputPath("transcript.sh");
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${SCRIPT.join("\n")}\n`);
  return path;
}

async function start(page: Page): Promise<{ terminal: Locator; surface: Locator; jump: Locator }> {
  await page.addInitScript((key) => localStorage.setItem(key, "on"), SETTING);
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  await terminal.getByRole("textbox").focus();
  await page.keyboard.type(`bash ${script()}`);
  await page.keyboard.press("Enter");
  const surface = page.locator("[data-dsp-surface]");
  await expect(surface.getByText("answer 200. part 4")).toBeInViewport({ timeout: 20_000 });
  return { terminal, surface, jump: surface.locator("[data-jump-to-bottom]") };
}

const top = async (row: Locator): Promise<number> => (await row.boundingBox())?.y ?? Number.NaN;

/** Turns the wheel until the text is on the screen. A step taller than the screen can pass the text by. */
async function wheelTo(page: Page, surface: Locator, text: string, step: number): Promise<void> {
  await surface.hover({ position: { x: 200, y: 100 } });
  const found = surface.getByText(text, { exact: true });
  await expect(async () => {
    await page.mouse.wheel(0, step);
    await expect(found).toBeInViewport({ timeout: 50 });
  }).toPass({ intervals: [0], timeout: 30_000 });
}

test("the button goes back to the end, marks output that came meanwhile, and leaves the terminal its keyboard", async ({
  page,
}) => {
  const { terminal, surface, jump } = await start(page);
  await wheelTo(page, surface, "question 190.", -400);
  await expect(jump).toHaveAccessibleName("Jump to bottom");
  const read = surface.getByText("question 190.", { exact: true });
  const before = await top(read);

  await page.keyboard.press("Shift+K");
  await expect(jump).toHaveAccessibleName("Jump to bottom, new output below");
  expect(await top(read), "new output does not move what is being read").toBe(before);

  await jump.click();
  await expect(surface.getByText("answer 201. part 5")).toBeInViewport();
  await expect(jump).toHaveCount(0);
  await expect(terminal.getByRole("textbox")).toBeFocused();

  await page.keyboard.press("Shift+K");
  await expect(surface.getByText("stream end"), "a reply that grows is followed again").toBeAttached();
  await expect(surface.getByText("answer 201. part 5")).toBeInViewport();
  await expect(jump).toHaveCount(0);
});

/** The label of the tool calls' fold in turn `n`. */
const foldOf = (surface: Locator, n: number): Locator =>
  surface
    .locator("details", { hasText: `tool ${n}.` })
    .first()
    .locator("summary")
    .first();

test("a fold opened at the end grows downward, and is still open after scrolling away and back", async ({ page }) => {
  const { surface, jump } = await start(page);
  const label = foldOf(surface, 200);
  const before = await top(label);
  await label.click();
  await expect(surface.getByText("tool 200.")).toBeVisible();
  expect(Math.abs((await top(label)) - before)).toBeLessThan(2);

  await wheelTo(page, surface, "question 190.", -400);
  await expect(jump).toBeVisible();
  await jump.click();
  await expect(surface.getByText("answer 200. part 4")).toBeInViewport();
  await expect(surface.getByText("tool 200."), "the fold keeps what the user chose").toBeVisible();
});

test("a dock that grows and a window that shrinks leave the end on the screen", async ({ page }) => {
  const { surface, jump } = await start(page);
  await page.keyboard.press("Shift+K");
  await page.keyboard.press("Shift+K");
  await expect(surface.getByText("stream end")).toBeAttached();
  const last = surface.getByText("answer 201. part 5");
  await page.keyboard.press("Shift+K");
  await expect(surface.getByText("dock three")).toBeVisible();
  await expect(last).toBeInViewport();
  await expect(jump).toHaveCount(0);

  await page.setViewportSize({ width: 900, height: 500 });
  await expect(last).toBeInViewport();
  await expect(jump).toHaveCount(0);
});

test("a fold above the screen that takes the keyboard is shown, and the end does not pull the view back", async ({
  page,
}) => {
  const { surface, jump } = await start(page);
  await page.setViewportSize({ width: 1280, height: 420 });
  const label = foldOf(surface, 199);
  await expect(label).not.toBeInViewport();
  await label.focus();
  await expect(jump).toBeVisible();
  await expect(label).toBeInViewport();
  await page.keyboard.press("Enter");
  await expect(surface.getByText("tool 199.")).toBeInViewport();
  await expect(jump).toBeVisible();
});

/** The rows that are fully drawn: the others are their text only. */
const drawn = (surface: Locator): Locator => surface.locator("[data-drawn]");

const selected = (page: Page): Promise<string> => page.evaluate(() => window.getSelection()?.toString() ?? "");

test("only the rows near the screen are drawn, and the browser's find reaches the others and stays on its match", async ({
  page,
}) => {
  const { surface } = await start(page);
  const first = surface.getByText("question 3.", { exact: true });
  const firstDrawn = drawn(surface).filter({ hasText: /^question 3\.$/ });
  await expect(first).toHaveCount(1);
  expect(await drawn(surface).count()).toBeLessThan(TURNS / 2);
  await expect(firstDrawn).toHaveCount(0);

  expect(await page.evaluate(() => "find" in window && (window.find as (text: string) => boolean)("question 3."))).toBe(
    true,
  );
  // Not every browser scrolls to what a page asks it to find. The row stays when its text is drawn anew.
  await surface
    .locator("[data-row-key]")
    .filter({ hasText: /^question 3\.$/ })
    .scrollIntoViewIfNeeded();
  await expect(firstDrawn).toHaveCount(1);
  expect(await selected(page)).toBe("question 3.");
});

test("select all takes the whole transcript, in order, without what is folded", async ({ page }) => {
  const { surface } = await start(page);
  await surface.evaluate((all) => window.getSelection()?.selectAllChildren(all));
  const asked = Array.from({ length: TURNS }, (_, at) => `question ${at + 1}.`);
  await expect.poll(async () => (await selected(page)).match(/question \d+\./g) ?? []).toEqual(asked);
  expect(await selected(page)).not.toContain("line 3");
});

test("a selection keeps its letters while its row becomes text and is drawn again", async ({ page }) => {
  const { surface, jump } = await start(page);
  await wheelTo(page, surface, "question 190.", -400);
  const row = drawn(surface).filter({ hasText: "question 190." });
  await surface.getByText("question 190.", { exact: true }).evaluate((text) => {
    const letters = text.firstChild;
    if (letters !== null) window.getSelection()?.setBaseAndExtent(letters, 4, letters, 12);
  });
  expect(await selected(page)).toBe("tion 190");
  await wheelTo(page, surface, "question 160.", -400);
  await expect(row).toHaveCount(0);
  expect(await selected(page)).toBe("tion 190");
  await jump.click();
  await wheelTo(page, surface, "question 190.", -400);
  await expect(row).toHaveCount(1);
  expect(await selected(page)).toBe("tion 190");
});

test("what is read stays in its place when the rows above turn out to be of another height", async ({ page }) => {
  const { surface } = await start(page);
  await wheelTo(page, surface, "question 197.", -200);
  const read = surface.getByText("question 197.", { exact: true });
  // Every prompt here is one line. Those never measured have the height their text was guessed to have.
  const measured = () =>
    surface.locator("[data-row-key^=u]").evaluateAll((rows) => new Set(rows.map((row) => row.clientHeight)).size === 1);
  await expect.poll(measured, { timeout: 20_000 }).toBe(true);
  // The wheel's own animation has ended.
  let before = Number.NaN;
  await expect
    .poll(async () => {
      const last = before;
      before = await top(read);
      return before - last;
    })
    .toBe(0);
  // In a window of another width every height is a guess again, though a line of text is as wide as it was.
  await page.setViewportSize({ width: 1100, height: page.viewportSize()?.height ?? 720 });
  await expect.poll(measured, { intervals: [20] }).toBe(false);
  expect(Math.abs((await top(read)) - before), "while they are guessed").toBeLessThan(2);
  await expect.poll(measured, { timeout: 20_000 }).toBe(true);
  expect(Math.abs((await top(read)) - before), "once they are measured").toBeLessThan(2);
});

test.describe("on a phone", () => {
  test.use(PHONE);

  test("a tap on the button leaves the keyboard as it was, open or closed", async ({ page }) => {
    await page.addInitScript((key) => localStorage.setItem(key, "on"), SETTING);
    const terminal = await openPhoneTerminal(page);
    await page.keyboard.type(`bash ${script()}`);
    await page.keyboard.press("Enter");
    const surface = page.locator("[data-dsp-surface]");
    const last = surface.getByText("answer 200. part 4");
    const jump = surface.locator("[data-jump-to-bottom]");
    const input = terminal.getByRole("textbox");
    await expect(last).toBeInViewport({ timeout: 20_000 });
    for (const open of [true, false]) {
      // oxlint-disable-next-line no-await-in-loop -- one state of the keyboard after the other
      await (open ? input.focus() : input.blur());
      // oxlint-disable-next-line no-await-in-loop -- as above
      await surface.getByText("question 190.", { exact: true }).evaluate((row) => row.scrollIntoView());
      // oxlint-disable-next-line no-await-in-loop -- as above
      await jump.tap();
      // oxlint-disable-next-line no-await-in-loop -- as above
      await expect(last).toBeInViewport();
      // oxlint-disable-next-line no-await-in-loop -- as above
      await (open ? expect(input).toBeFocused() : expect(input).not.toBeFocused());
    }
  });
});
