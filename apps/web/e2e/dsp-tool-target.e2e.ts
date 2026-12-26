import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { expect, openNewTerminal, test } from "./fixtures.ts";

test.use({ serviceWorkers: "block", viewport: { width: 1400, height: 800 } });

const SETTING = "doriface.terminal.native-surfaces";
const FILE_NAME = "terminal-opening-matrix.tsx";
const PATH = `/Users/someone/projects/personal/doriterm/apps/web/src/terminal/${FILE_NAME}`;
const TOOL = `{"id":"t1","k":"tool","p":{"title":"read","status":"done","collapsed":true,"target":"${PATH}","targetShort":"${FILE_NAME}"},"c":[]}`;

const SCRIPT = [
  "stty -echo -icanon min 1",
  `printf '\\033_dsp;q;{"q":"hello","v":[1],"app":"omo"}\\033\\\\\\033[c'`,
  `printf '\\033_dsp;o;{"id":"s1","mode":"inline","title":"omo","role":"omo.session"}\\033\\\\'`,
  `printf '\\033_dsp;f;{"sf":"s1","s":1,"ops":[["add","main","s1",null,{"id":"main","k":"col","c":[${TOOL}]}]]}\\033\\\\'`,
  `while IFS= read -rsn1 c; do [ "$c" = Z ] && break; done`,
];

test("a tool call shows its whole path, and only the file name while the row is too narrow", async ({ page }) => {
  await page.addInitScript((key) => localStorage.setItem(key, "on"), SETTING);
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  const script = test.info().outputPath("tool-target.sh");
  mkdirSync(dirname(script), { recursive: true });
  writeFileSync(script, `${SCRIPT.join("\n")}\n`);
  await terminal.getByRole("textbox").focus();
  await page.keyboard.type(`bash ${script}`);
  await page.keyboard.press("Enter");

  const row = page.locator("[data-dsp-surface] summary", { hasText: "read" });
  await expect(row).toContainText(PATH, { useInnerText: true, timeout: 20_000 });
  await page.screenshot({ path: test.info().outputPath("wide.png") });

  await page.setViewportSize({ width: 800, height: 800 });
  await expect(row).not.toContainText(PATH, { useInnerText: true });
  await expect(row).toContainText(FILE_NAME, { useInnerText: true });
  await expect(row.getByTitle(PATH), "the whole path stays reachable as the tooltip").toBeVisible();
  await page.screenshot({ path: test.info().outputPath("narrow.png") });

  await page.setViewportSize({ width: 1400, height: 800 });
  await expect(row, "the whole path returns with the room for it").toContainText(PATH, { useInnerText: true });
});
