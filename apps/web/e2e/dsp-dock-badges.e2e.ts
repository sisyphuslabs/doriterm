import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { Page } from "@playwright/test";
import { expect, openNewTerminal, test } from "./fixtures.ts";

// The dock's Goal and activity badges (2026-12-22 backlog): icon-only, each opening a Popover on click.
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

const ago = (ms: number): number => Date.now() - ms;

const activityDock = (activity: object): string =>
  JSON.stringify({
    id: "dock",
    k: "col",
    c: [
      {
        id: "dock/bar",
        k: "row",
        c: [{ id: "dock/bar/badges", k: "row", c: [{ id: "dock/activity", k: "activity", p: activity }] }],
      },
    ],
  });

const drawsActivityBadge = (activity: object): string[] => [
  "stty -echo -icanon min 1",
  HELLO,
  `printf '\\033_dsp;o;{"id":"s1","mode":"inline","title":"omo","role":"omo.session"}\\033\\\\'`,
  frame(
    1,
    `[["add","main","s1",null,{"id":"main","k":"col","c":[]}],["add","dock","s1",null,${activityDock(activity)}]]`,
  ),
  "cat",
];

test("the activity badge shows the running count, and every kind of work in its section on click", async ({ page }) => {
  await start(
    page,
    drawsActivityBadge({
      count: 7,
      items: [
        { id: "task:st_1", group: "subagents", kind: "task", label: "audit the docs", startedAt: ago(65_000) },
        { id: "bash:bash_1", group: "background", kind: "bash", label: "bun run test", startedAt: ago(12_000) },
        { id: "eval:toolu_1", group: "background", kind: "eval", label: "detached cell", startedAt: ago(3000) },
        {
          id: "monitor:bash_2",
          group: "monitors",
          kind: "monitor",
          label: "watch CI",
          startedAt: ago(30_000),
          persistent: true,
          paused: true,
        },
        {
          id: "monitor:bash_3",
          group: "monitors",
          kind: "monitor",
          label: "wait for deploy",
          startedAt: ago(30_000),
          persistent: false,
          paused: false,
          deadline: Date.now() + 300_000,
        },
        {
          id: "bash:bash_9",
          group: "background",
          kind: "bash",
          label: "old build",
          startedAt: ago(20_000),
          endedAt: ago(2000),
        },
      ],
      more: { subagents: 0, background: 2, monitors: 0 },
    }),
    "activity-badge",
  );
  const badge = page.getByRole("button", { name: "Activity: 7 running" });
  await expect(badge).toBeVisible({ timeout: 20_000 });
  await expect(badge).toContainText("7");

  await badge.click();
  const popover = page.getByRole("dialog", { name: "Activity: 7 running" });
  await expect(popover.getByRole("heading")).toHaveText(["Subagents", "Background", "Monitors"]);
  const labels = ["audit the docs", "bun run test", "detached cell", "watch CI", "wait for deploy", "old build"];
  await Promise.all(labels.map((label) => expect(popover).toContainText(label)));
  await expect(popover).toContainText("+2 more");
  await expect(popover).toContainText("standing · paused");
  await expect(popover).toContainText("until");
  await expect(popover.getByText(/^ended · 0:1\d$/)).toHaveCount(1);
  await expect(popover).toBeInViewport();

  // The elapsed time is derived in the page from the start, so it moves on its own while the popover is open.
  const first = popover.getByRole("timer").first();
  const shown = await first.textContent();
  await expect.poll(() => first.textContent()).not.toBe(shown);
});

test("the activity badge shows no count while only ended work is listed", async ({ page }) => {
  await start(
    page,
    drawsActivityBadge({
      count: 0,
      items: [
        {
          id: "monitor:bash_1",
          group: "monitors",
          kind: "monitor",
          label: "watch CI",
          startedAt: ago(9000),
          endedAt: ago(1000),
          deadline: Date.now() + 300_000,
        },
      ],
      more: { subagents: 0, background: 0, monitors: 0 },
    }),
    "activity-badge-ended",
  );
  const badge = page.getByRole("button", { name: "Activity: nothing running" });
  await expect(badge).toBeVisible({ timeout: 20_000 });
  await expect(badge).not.toContainText(/\d/);

  await badge.click();
  const popover = page.getByRole("dialog", { name: "Activity: nothing running" });
  await expect(popover).toContainText("watch CI");
  await expect(popover).not.toContainText("until");
});
