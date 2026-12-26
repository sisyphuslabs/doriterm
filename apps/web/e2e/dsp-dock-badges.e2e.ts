import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { Page } from "@playwright/test";
import { expect, openNewTerminal, test } from "./fixtures.ts";

// The dock's Goal, Subagents and DAG badges (2026-12-22 backlog): icon-only, each opening a Popover on click.
test.use({ serviceWorkers: "block" });

const SETTING = "doriface.terminal.native-surfaces";
const HELLO = `printf '\\033_dsp;q;{"q":"hello","v":[1],"app":"omo"}\\033\\\\\\033[c'`;
const frame = (seq: number, ops: string): string => `printf '\\033_dsp;f;{"sf":"s1","s":${seq},"ops":${ops}}\\033\\\\'`;

const DOCK_WITH_GOAL =
  '{"id":"dock","k":"col","c":[{"id":"dock/bar","k":"row","c":[{"id":"dock/bar/badges","k":"row","c":[{"id":"dock/goal","k":"goal","p":{"text":"Ship the DSP dock badges"}}]}]}]}';

const DRAWS_A_GOAL_BADGE = [
  "stty -echo -icanon min 1",
  HELLO,
  `printf '\\033_dsp;o;{"id":"s1","mode":"inline","title":"omo","role":"omo.session"}\\033\\\\'`,
  frame(1, `[["add","main","s1",null,{"id":"main","k":"col","c":[]}],["add","dock","s1",null,${DOCK_WITH_GOAL}]]`),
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

test("the goal badge shows only an icon while a goal is active, and its text in a popover on click", async ({
  page,
}) => {
  await start(page, DRAWS_A_GOAL_BADGE, "goal-badge");
  const badge = page.getByRole("button", { name: /Goal:/ });
  await expect(badge).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("Ship the DSP dock badges")).toHaveCount(0);

  await badge.click();
  const popover = page.getByRole("dialog", { name: /Goal:/ });
  await expect(popover).toContainText("Ship the DSP dock badges");
  // The dock sits pinned to the bottom of the viewport, so a popover that only positioned itself below its
  // trigger (never flipping up when there is no room) would render off the bottom edge of the screen.
  await expect(popover).toBeInViewport();

  // Escape never reaches the popover's document listener: the terminal's own focused textarea consumes it first
  // (kitty keyboard mode), so an outside click is this surface's real close path.
  await page.mouse.click(5, 5);
  await expect(popover).toHaveCount(0);
});

const DOCK_WITH_SUBAGENTS =
  '{"id":"dock","k":"col","c":[{"id":"dock/bar","k":"row","c":[{"id":"dock/bar/badges","k":"row","c":[{"id":"dock/subagents","k":"subagents","p":{"count":2,"items":[{"id":"c1","label":"audit the docs","status":"running"},{"id":"c2","label":"write the tests","status":"running"}]}}]}]}]}';

const DRAWS_SUBAGENTS_BADGE = [
  "stty -echo -icanon min 1",
  HELLO,
  `printf '\\033_dsp;o;{"id":"s1","mode":"inline","title":"omo","role":"omo.session"}\\033\\\\'`,
  frame(1, `[["add","main","s1",null,{"id":"main","k":"col","c":[]}],["add","dock","s1",null,${DOCK_WITH_SUBAGENTS}]]`),
  "cat",
];

test("the subagents badge shows the running count, and each one's status in a popover on click", async ({ page }) => {
  await start(page, DRAWS_SUBAGENTS_BADGE, "subagents-badge");
  const badge = page.getByRole("button", { name: "2 subagents running" });
  await expect(badge).toBeVisible({ timeout: 20_000 });
  await expect(badge).toContainText("2");

  await badge.click();
  const popover = page.getByRole("dialog", { name: "2 subagents running" });
  await expect(popover).toContainText("audit the docs");
  await expect(popover).toContainText("write the tests");
  await expect(popover).toBeInViewport();
});
