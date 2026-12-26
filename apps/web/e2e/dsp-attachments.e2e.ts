import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { Page } from "@playwright/test";
import { expect, openNewTerminal, test } from "./fixtures.ts";

// The composer's pending-attachment row (2026-12-22 backlog: composer 첨부파일 핸들링): a horizontally scrollable row of
// square cards above the composer, and a click on one sends the same "remove" event the extension turns into
// dropping that marker from the composer text.
test.use({ serviceWorkers: "block" });

const SETTING = "doriface.terminal.native-surfaces";
const HELLO = `printf '\\033_dsp;q;{"q":"hello","v":[1],"app":"omo"}\\033\\\\\\033[c'`;
const frame = (seq: number, ops: string): string => `printf '\\033_dsp;f;{"sf":"s1","s":${seq},"ops":${ops}}\\033\\\\'`;

const DOCK_WITH_ATTACHMENTS =
  '{"id":"dock","k":"col","c":[{"id":"dock/attachments","k":"attachments","p":{"items":[{"id":"1","label":"Image #1"},{"id":"2","label":"Image #2"}]}},{"id":"dock/editor","k":"editor","p":{"role":"omo.composer","text":"[Image #1] [Image #2] ","cursor":22}}]}';

const SCRIPT = [
  "stty -echo -icanon min 1",
  HELLO,
  `printf '\\033_dsp;o;{"id":"s1","mode":"inline","title":"omo","role":"omo.session"}\\033\\\\'`,
  frame(
    1,
    `[["add","main","s1",null,{"id":"main","k":"col","c":[]}],["add","dock","s1",null,${DOCK_WITH_ATTACHMENTS}]]`,
  ),
  `buf=; while IFS= read -rsn1 c; do buf="$buf$c"; [ "\${#buf}" -gt 300 ] && buf="\${buf:150}"; case "$buf" in *'"ev":"remove"'*'"id":"dock/attachments"'*'"item":"2"'*) echo remove-ok; buf=;; esac; done`,
];

async function start(page: Page): Promise<ReturnType<typeof openNewTerminal> extends Promise<infer T> ? T : never> {
  await page.addInitScript((key) => localStorage.setItem(key, "on"), SETTING);
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  const path = test.info().outputPath("attachments.sh");
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${SCRIPT.join("\n")}\n`);
  await terminal.getByRole("textbox").focus();
  await page.keyboard.type(`bash ${path}`);
  await page.keyboard.press("Enter");
  return terminal;
}

test("the attachment row shows a labeled card per pending image, and a click sends its own remove event", async ({
  page,
}) => {
  const terminal = await start(page);
  const surface = page.locator("[data-dsp-surface]");
  const row = surface.getByRole("list", { name: "Attachments" });
  await expect(row).toBeVisible({ timeout: 20_000 });

  const first = row.getByRole("listitem", { name: /Image #1/ });
  const second = row.getByRole("listitem", { name: /Image #2/ });
  await expect(first).toBeVisible();
  await expect(second).toBeVisible();

  await second.click();
  await expect(terminal, "clicking the second card removes that one, not the first").toContainText("remove-ok", {
    timeout: 20_000,
  });
});
