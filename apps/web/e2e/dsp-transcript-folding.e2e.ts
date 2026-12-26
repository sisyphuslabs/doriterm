import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { Locator, Page } from "@playwright/test";
import { expect, openNewTerminal, test } from "./fixtures.ts";

// A running tool call or an in-progress thought stays open; each collapses once it is no longer live (2026-12-22
// backlog: "스트리밍 중인 도구 호출, Thinking 블럭은 계속 보여주고 완료되면 닫기").
test.use({ serviceWorkers: "block" });

const SETTING = "doriface.terminal.native-surfaces";
const HELLO = `printf '\\033_dsp;q;{"q":"hello","v":[1],"app":"omo"}\\033\\\\\\033[c'`;
const WAIT_FOR = `wait_for() { while IFS= read -rsn1 c; do [ "$c" = "$1" ] && return; done; }`;
const frame = (seq: number, ops: string): string => `printf '\\033_dsp;f;{"sf":"s1","s":${seq},"ops":${ops}}\\033\\\\'`;

const MAIN_WITH_RUNNING = `{"id":"main","k":"col","c":[
  {"id":"t1","k":"tool","p":{"name":"read","title":"read","status":"running"},"c":[{"id":"t1/in","k":"code","p":{"text":"read file.ts"}}]},
  {"id":"th1","k":"col","p":{"chatPart":"thought","live":true,"collapsed":false},"c":[{"id":"th1/t","k":"md","p":{"text":"figuring it out"}}]}
]}`;

const SCRIPT = [
  "stty -echo -icanon min 1",
  WAIT_FOR,
  HELLO,
  `printf '\\033_dsp;o;{"id":"s1","mode":"inline","title":"omo","role":"omo.session"}\\033\\\\'`,
  frame(1, `[["add","main","s1",null,${MAIN_WITH_RUNNING}]]`),
  "echo ready",
  "wait_for K",
  frame(2, `[["set","t1",{"status":"done","collapsed":true}]]`),
  frame(3, `[["set","th1",{"live":false,"collapsed":true}]]`),
  "echo settled",
  "wait_for Z",
];

async function start(page: Page): Promise<Locator> {
  await page.addInitScript((key) => localStorage.setItem(key, "on"), SETTING);
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  const path = test.info().outputPath("folding.sh");
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${SCRIPT.join("\n")}\n`);
  await terminal.getByRole("textbox").focus();
  await page.keyboard.type(`bash ${path}`);
  await page.keyboard.press("Enter");
  return terminal;
}

test("a running tool call and an in-progress thought stay open, then collapse once they finish", async ({ page }) => {
  const terminal = await start(page);
  await expect(terminal).toContainText("ready", { timeout: 20_000 });

  const toolInput = page.locator("[data-dsp-surface] :text('read file.ts')");
  const thought = page.locator("[data-dsp-surface] :text('figuring it out')");
  await expect(toolInput).toBeVisible({ timeout: 20_000 });
  await expect(thought).toBeVisible({ timeout: 20_000 });

  await page.keyboard.press("Shift+K");
  await expect(terminal).toContainText("settled", { timeout: 20_000 });
  await expect(toolInput).toBeHidden();
  await expect(thought).toBeHidden();
});
