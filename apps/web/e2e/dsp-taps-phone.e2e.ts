import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";
import { key, openPhoneTerminal, PHONE } from "./phone-key-bar.ts";

// What a program draws over the terminal can be tapped while the phone's keyboard is open (#5307). A tap that takes the
// focus from the terminal closes the keyboard, the rows move, and the click lands beside what was tapped.
test.use({ ...PHONE, serviceWorkers: "block" });

const DOC = { id: "main/doc", k: "doc", p: { text: "alpha beta gamma delta", edit: true, title: "Notes" } };
const NODES = [
  {
    id: "dock/q",
    k: "questions",
    p: {
      variant: "steps",
      items: [{ id: "color", prompt: "Which color?", choices: ["red", "blue"] }],
    },
  },
  { id: "dock/go", k: "button", p: { text: "Run it", actions: { click: "go" } } },
  { id: "dock/list", k: "list", p: {}, c: [{ id: "row-a", k: "item", p: { label: "first row" } }] },
];
const OPS = JSON.stringify([
  ["add", "main", "s1", null, { id: "main", k: "col", c: [DOC] }],
  ["add", "dock", "s1", null, { id: "dock", k: "col", c: NODES }],
]);
/** Says each event it is sent on a line of its own. */
const PROGRAM = [
  "stty -echo -icanon min 1",
  `printf '\\033_dsp;q;{"q":"hello","v":[1],"app":"omo"}\\033\\\\\\033[c'`,
  `printf '\\033_dsp;o;{"id":"s1","mode":"inline","title":"omo","role":"omo.session"}\\033\\\\'`,
  `printf '\\033_dsp;f;{"sf":"s1","s":1,"ops":${OPS}}\\033\\\\'`,
  `buf=; while IFS= read -rsn1 c; do buf="$buf$c"; case "$buf" in`,
  `*'"ev":"change"'*blue*) echo got-answer; buf=;;`,
  `*'"act":"go"'*) echo got-button; buf=;;`,
  `*'"ev":"select"'*row-a*) echo got-row; buf=;;`,
  "esac; done",
].join("\n");

async function drawn(page: Page) {
  await page.addInitScript(() => localStorage.setItem("doriface.terminal.native-surfaces", "on"));
  const terminal = await openPhoneTerminal(page);
  const path = test.info().outputPath("taps.sh");
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${PROGRAM}\n`);
  await page.keyboard.type(`bash ${path}`);
  await page.keyboard.press("Enter");
  const surface = page.locator("[data-dsp-surface]");
  await expect(surface).toBeVisible({ timeout: 20_000 });
  return { terminal, surface };
}

test("answers, buttons and rows a program draws take a tap, and the keyboard stays", async ({ page }) => {
  const { terminal, surface } = await drawn(page);
  const taps = [
    [surface.getByRole("radio", { name: "blue" }), "got-answer"],
    [surface.getByRole("button", { name: "Run it" }), "got-button"],
    [surface.getByRole("option", { name: "first row" }), "got-row"],
  ] as const;
  for (const [control, said] of taps) {
    // oxlint-disable-next-line no-await-in-loop -- one tap after the other, on the same open keyboard
    await expect(control).toBeVisible({ timeout: 20_000 });
    // oxlint-disable-next-line no-await-in-loop -- as above
    await control.tap();
    // oxlint-disable-next-line no-await-in-loop -- as above
    await expect(terminal).toContainText(said, { timeout: 10_000 });
    // oxlint-disable-next-line no-await-in-loop -- as above
    await expect(terminal.getByRole("textbox")).toBeFocused();
    // oxlint-disable-next-line no-await-in-loop -- as above
    await expect(key(page, "Hide keyboard")).toBeVisible();
  }
});

test("a tap in the text of an open document places the caret there, and the editing goes on", async ({ page }) => {
  const { surface } = await drawn(page);
  await surface.getByText("alpha beta gamma delta").dblclick();
  const text = surface.locator("textarea");
  await expect(text).toBeFocused();
  const caret = () => text.evaluate((field: HTMLTextAreaElement) => field.selectionStart);
  await text.tap({ position: { x: 20, y: 20 } });
  await expect(text).toBeFocused();
  const near = await caret();
  await text.tap({ position: { x: 120, y: 20 } });
  await expect.poll(caret).toBeGreaterThan(near);
  await expect(text).toBeFocused();
});
