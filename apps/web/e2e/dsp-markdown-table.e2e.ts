// A GFM table in an assistant reply ("| a | b |" + its "| --- | --- |" separator) rendered as the raw pipe syntax
// instead of an actual table, because Prose (content/markdown.tsx) had no table block type at all.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { Page } from "@playwright/test";
import { expect, openNewTerminal, test } from "./fixtures.ts";

test.use({ serviceWorkers: "block" });

const SETTING = "doriface.terminal.native-surfaces";
const HELLO = `printf '\\033_dsp;q;{"q":"hello","v":[1],"app":"omo"}\\033\\\\\\033[c'`;
// The ops JSON is passed as printf's own %s argument, not interpolated into the format string: a table's text needs
// a literal \n for JSON to parse it as one string with embedded newlines, and printf's format string would otherwise
// consume that \n itself and turn it into a real newline, corrupting the JSON before it ever reaches the extension.
const frame = (seq: number, ops: string): string =>
  `printf '\\033_dsp;f;{"sf":"s1","s":${seq},"ops":%s}\\033\\\\' '${ops.replaceAll("'", `'\\''`)}'`;

const TABLE_TEXT = "| Name | Role |\\n| --- | ---: |\\n| Ada | Engineer |\\n| Grace | Admiral |";
const REPLY =
  '{"id":"main/turn1/a","k":"col","p":{"chatPart":"reply"},' +
  `"c":[{"id":"main/turn1/a/t","k":"md","p":{"text":"${TABLE_TEXT}"}}]}`;
const TURN =
  '{"id":"main/turn1","k":"turn","p":{"collapsed":false},' +
  `"c":[{"id":"main/turn1/u","k":"col","p":{"chatPart":"prompt"},"c":[{"id":"main/turn1/u/t","k":"text","p":{"text":"show a table"}}]},${REPLY}]}`;

const DRAWS_TABLE = [
  "stty -echo -icanon min 1",
  HELLO,
  `printf '\\033_dsp;o;{"id":"s1","mode":"inline","title":"omo","role":"omo.session"}\\033\\\\'`,
  frame(1, `[["add","main","s1",null,{"id":"main","k":"col","c":[${TURN}]}]]`),
  "cat",
];

async function start(page: Page, program: readonly string[], name: string) {
  await page.addInitScript((key) => localStorage.setItem(key, "on"), SETTING);
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  const path = test.info().outputPath(`${name}.sh`);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${program.join("\n")}\n`);
  await terminal.getByRole("textbox").focus();
  await page.keyboard.type(`bash ${path}`);
  await page.keyboard.press("Enter");
  return terminal;
}

test("a GFM table in an assistant reply renders as a real table, not raw pipe syntax", async ({ page }) => {
  await start(page, DRAWS_TABLE, "markdown-table");

  const surface = page.locator("[data-dsp-surface]");
  const table = surface.locator("table");
  await expect(table).toBeVisible({ timeout: 20_000 });
  await expect(table.locator("thead th").nth(0)).toHaveText("Name");
  await expect(table.locator("thead th").nth(1)).toHaveText("Role");
  await expect(table.locator("tbody tr").nth(0).locator("td").nth(0)).toHaveText("Ada");
  await expect(table.locator("tbody tr").nth(0).locator("td").nth(1)).toHaveText("Engineer");
  await expect(table.locator("tbody tr").nth(1).locator("td").nth(0)).toHaveText("Grace");
  await expect(table.locator("tbody tr").nth(1).locator("td").nth(1)).toHaveText("Admiral");

  // The raw markdown syntax (the separator row's dashes) must not leak through as literal visible text anywhere.
  await expect(surface.getByText("---", { exact: false })).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath("markdown-table.png") });
});

const MISMATCH_TEXT = "a | b\\n---";
const SHORT_ROW_TEXT = "| x | y | z |\\n| --- | --- | --- |\\n| only-one |\\n| p | q | r | extra |";
const REPLY_2 =
  '{"id":"main/turn1/a","k":"col","p":{"chatPart":"reply"},' +
  `"c":[{"id":"main/turn1/a/t","k":"md","p":{"text":"${MISMATCH_TEXT}\\n\\n${SHORT_ROW_TEXT}"}}]}`;
const TURN_2 =
  '{"id":"main/turn1","k":"turn","p":{"collapsed":false},' +
  `"c":[{"id":"main/turn1/u","k":"col","p":{"chatPart":"prompt"},"c":[{"id":"main/turn1/u/t","k":"text","p":{"text":"edge cases"}}]},${REPLY_2}]}`;

const DRAWS_EDGE_CASES = [
  "stty -echo -icanon min 1",
  HELLO,
  `printf '\\033_dsp;o;{"id":"s1","mode":"inline","title":"omo","role":"omo.session"}\\033\\\\'`,
  frame(1, `[["add","main","s1",null,{"id":"main","k":"col","c":[${TURN_2}]}]]`),
  "cat",
];

test("a header/separator cell-count mismatch is left as plain text, and a mismatched body row is padded or truncated to the header", async ({
  page,
}) => {
  await start(page, DRAWS_EDGE_CASES, "markdown-table-edges");
  const surface = page.locator("[data-dsp-surface]");

  // GFM requires the delimiter row to have the same cell count as the header; "a | b" over "---" (one cell) is not
  // a table at all, so it must render as its own literal text, not a one-column table.
  await expect(surface.getByText("a | b")).toBeVisible({ timeout: 20_000 });
  await expect(surface.locator("table")).toHaveCount(1);

  const table = surface.locator("table");
  const bodyRows = table.locator("tbody tr");
  await expect(bodyRows).toHaveCount(2);
  // "| only-one |" has 1 cell against a 3-column header: the other two cells pad in empty, never "undefined".
  await expect(bodyRows.nth(0).locator("td")).toHaveCount(3);
  await expect(bodyRows.nth(0).locator("td").nth(0)).toHaveText("only-one");
  await expect(bodyRows.nth(0).locator("td").nth(1)).toHaveText("");
  // "| p | q | r | extra |" has 4 cells against the same 3-column header: the 4th is dropped, not drawn past it.
  await expect(bodyRows.nth(1).locator("td")).toHaveCount(3);
  await expect(surface.getByText("extra")).toHaveCount(0);
});
