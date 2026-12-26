import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { expect, openNewTerminal, test } from "./fixtures.ts";

// A finished turn's own messages (the user's prompt, the assistant's reply) always stay visible; only a run of tool
// calls between messages folds, and only once it is no longer the live turn (2026-12-22, revising "끝난 턴 접기").
test.use({ serviceWorkers: "block" });

const SETTING = "doriface.terminal.native-surfaces";
const HELLO = `printf '\\033_dsp;q;{"q":"hello","v":[1],"app":"omo"}\\033\\\\\\033[c'`;
const WAIT_FOR = `wait_for() { while IFS= read -rsn1 c; do [ "$c" = "$1" ] && return; done; }`;
const frame = (seq: number, ops: string): string => `printf '\\033_dsp;f;{"sf":"s1","s":${seq},"ops":${ops}}\\033\\\\'`;

const TOOL_CALL =
  '{"id":"main/turn1/t1","k":"tool","p":{"name":"read_file","title":"read_file","status":"done"},"c":[]}';
const TURN_1 = `{"id":"main/turn1","k":"turn","p":{"collapsed":false},"c":[{"id":"main/turn1/u","k":"col","p":{"chatPart":"prompt"},"c":[{"id":"main/turn1/u/t","k":"text","p":{"text":"What is the weather today"}}]},${TOOL_CALL},{"id":"main/turn1/a","k":"col","p":{"chatPart":"reply"},"c":[{"id":"main/turn1/a/t","k":"md","p":{"text":"Sunny and warm"}}]}]}`;

const SCRIPT = [
  "stty -echo -icanon min 1",
  WAIT_FOR,
  HELLO,
  `printf '\\033_dsp;o;{"id":"s1","mode":"inline","title":"omo","role":"omo.session"}\\033\\\\'`,
  frame(1, `[["add","main","s1",null,{"id":"main","k":"col","c":[${TURN_1}]}]]`),
  "echo ready",
  "wait_for K",
  frame(
    2,
    `[["set","main/turn1",{"collapsed":true}],["add","main/turn2","main",null,{"id":"main/turn2","k":"turn","p":{"collapsed":false},"c":[{"id":"main/turn2/u","k":"col","p":{"chatPart":"prompt"},"c":[{"id":"main/turn2/u/t","k":"text","p":{"text":"And tomorrow"}}]},{"id":"main/turn2/a","k":"col","p":{"chatPart":"reply"},"c":[{"id":"main/turn2/a/t","k":"md","p":{"text":"Rain expected"}}]}]}]]`,
  ),
  "echo nextturn",
  "wait_for Z",
];

test("a finished turn keeps its own messages visible, and only its tool calls fold", async ({ page }) => {
  await page.addInitScript((key) => localStorage.setItem(key, "on"), SETTING);
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  const path = test.info().outputPath("turn-folding.sh");
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${SCRIPT.join("\n")}\n`);
  await terminal.getByRole("textbox").focus();
  await page.keyboard.type(`bash ${path}`);
  await page.keyboard.press("Enter");
  await expect(terminal).toContainText("ready", { timeout: 20_000 });

  const surface = page.locator("[data-dsp-surface]");
  await expect(surface).toContainText("What is the weather today", { timeout: 20_000 });
  await expect(surface).toContainText("Sunny and warm");
  const toolAside = surface.locator("summary", { hasText: "1 tool call" });
  await expect(toolAside).toBeVisible();

  await page.keyboard.press("Shift+K");
  await expect(terminal).toContainText("nextturn", { timeout: 20_000 });

  await expect(surface, "the finished turn's prompt stays visible").toContainText("What is the weather today");
  await expect(surface.getByText("Sunny and warm"), "its reply stays visible too, not folded away").toBeVisible();
  await expect(toolAside, "its tool call is still named, now folded").toBeVisible();
  await expect(surface, "the new, live turn is fully visible").toContainText("Rain expected");

  await toolAside.click();
  await expect(surface.getByText("read_file"), "expanding the tool aside reveals the call").toBeVisible();
  await expect(toolAside.getByText("1 tool call"), "the expanded aside keeps its label").toBeVisible();
  await toolAside.click();
  await expect(surface.getByText("read_file"), "collapsing it again hides the call").toBeHidden();
  await expect(surface, "the prompt and reply are unaffected by folding the tool aside").toContainText(
    "Sunny and warm",
  );
});
