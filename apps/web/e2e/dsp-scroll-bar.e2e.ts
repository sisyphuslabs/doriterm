import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { expect, openNewTerminal, test } from "./fixtures.ts";

test.use({ serviceWorkers: "block", viewport: { width: 1400, height: 800 } });

const SETTING = "doriface.terminal.native-surfaces";
const LINES = Array.from({ length: 60 }, (_, n) => ({ id: `l${n}`, k: "text", p: { text: `line ${n}.` }, c: [] }));
const LOG = { id: "log", k: "scroll", p: { stick: "end", bar: "always", max: { h: "12lines" } }, c: LINES };

const SCRIPT = [
  "stty -echo -icanon min 1",
  `printf '\\033_dsp;q;{"q":"hello","v":[1],"app":"omo"}\\033\\\\\\033[c'`,
  `printf '\\033_dsp;o;{"id":"s1","mode":"inline","title":"omo","role":"omo.session"}\\033\\\\'`,
  `printf '\\033_dsp;f;%s\\033\\\\' '${JSON.stringify({ sf: "s1", s: 1, ops: [["add", "main", "s1", null, { id: "main", k: "col", c: [LOG] }]] })}'`,
  `while IFS= read -rsn1 c; do [ "$c" = Z ] && break; done`,
];

test("a press on the bar of a list that follows its end goes there, and the list stays there", async ({ page }) => {
  await page.addInitScript((key) => localStorage.setItem(key, "on"), SETTING);
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  const script = test.info().outputPath("scroll-bar.sh");
  mkdirSync(dirname(script), { recursive: true });
  writeFileSync(script, `${SCRIPT.join("\n")}\n`);
  await terminal.getByRole("textbox").focus();
  await page.keyboard.type(`bash ${script}`);
  await page.keyboard.press("Enter");

  const list = page.locator('[data-id="log"]');
  await expect(list.getByText("line 59.", { exact: true })).toBeInViewport({ timeout: 20_000 });
  const box = await list.boundingBox();
  if (box === null) throw new Error("the list has no box");
  await page.mouse.move(box.x + box.width - 4, box.y + 4);
  await page.mouse.down();
  await expect(list.getByText("line 0.", { exact: true })).toBeInViewport();
  await page.mouse.up();
  await expect(list.getByRole("button", { name: "Jump to latest" })).toBeVisible();
  await expect(list.getByText("line 0.", { exact: true })).toBeInViewport();
});
