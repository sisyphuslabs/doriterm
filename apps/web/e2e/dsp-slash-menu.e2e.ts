import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { Page } from "@playwright/test";
import { expect, openNewTerminal, test } from "./fixtures.ts";
import { key as phoneKey, openPhoneTerminal, PHONE } from "./phone-key-bar.ts";

// The composer's slash-command menu (2026-12-22 backlog: composer 슬래시 커맨드): sits above the composer in normal
// flow, highlights one item, and a click on another sends the same "pick" event a keyboard Enter would.
test.use({ serviceWorkers: "block" });

const SETTING = "doriface.terminal.native-surfaces";
const HELLO = `printf '\\033_dsp;q;{"q":"hello","v":[1],"app":"omo"}\\033\\\\\\033[c'`;
const frame = (seq: number, ops: string): string => `printf '\\033_dsp;f;{"sf":"s1","s":${seq},"ops":${ops}}\\033\\\\'`;

const DOCK_WITH_SLASH_MENU =
  '{"id":"dock","k":"col","c":[{"id":"dock/slashmenu","k":"slashMenu","p":{"index":0,"items":[{"name":"help","description":"show help"},{"name":"model","description":"pick a model"}]}},{"id":"dock/editor","k":"editor","p":{"role":"omo.composer","text":"/","cursor":1}}]}';

const SCRIPT = [
  "stty -echo -icanon min 1",
  HELLO,
  `printf '\\033_dsp;o;{"id":"s1","mode":"inline","title":"omo","role":"omo.session"}\\033\\\\'`,
  frame(
    1,
    `[["add","main","s1",null,{"id":"main","k":"col","c":[]}],["add","dock","s1",null,${DOCK_WITH_SLASH_MENU}]]`,
  ),
  `buf=; while IFS= read -rsn1 c; do buf="$buf$c"; [ "\${#buf}" -gt 300 ] && buf="\${buf:150}"; case "$buf" in *'"ev":"pick"'*'"id":"dock/slashmenu"'*'"index":1'*) echo pick-ok; buf=;; esac; done`,
];

async function start(page: Page): Promise<ReturnType<typeof openNewTerminal> extends Promise<infer T> ? T : never> {
  await page.addInitScript((key) => localStorage.setItem(key, "on"), SETTING);
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  const path = test.info().outputPath("slash-menu.sh");
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${SCRIPT.join("\n")}\n`);
  await terminal.getByRole("textbox").focus();
  await page.keyboard.type(`bash ${path}`);
  await page.keyboard.press("Enter");
  return terminal;
}

test("the slash menu sits above the composer, highlights one item, and a click on another picks it", async ({
  page,
}) => {
  const terminal = await start(page);
  const surface = page.locator("[data-dsp-surface]");
  const menu = surface.getByRole("listbox", { name: "Slash commands" });
  await expect(menu).toBeVisible({ timeout: 20_000 });

  const help = menu.getByRole("option", { name: /help/ });
  const model = menu.getByRole("option", { name: /model/ });
  await expect(help).toHaveAttribute("aria-selected", "true");
  await expect(model).toHaveAttribute("aria-selected", "false");

  await model.click();
  await expect(terminal, "clicking the non-highlighted option sends its own index").toContainText("pick-ok", {
    timeout: 20_000,
  });
});

const LONG_RE_ITEMS = [
  { name: "reasoning", description: "Show or toggle reasoning" },
  { name: "recompile", description: "Recompile memory" },
  { name: "redraw", description: "Redraw screen" },
  { name: "reflect", description: "Run reflection" },
  { name: "reload", description: "Reload extensions and skills" },
  { name: "reload-rules", description: "Reload rules" },
  { name: "remember", description: "Persist memory" },
  { name: "remote", description: "Remote devices" },
  { name: "rename", description: "Rename the current session" },
  { name: "resume", description: "Resume a different session" },
  { name: "share", description: "Share session as gist" },
  { name: "tree", description: "Navigate session tree" },
];

const DOCK_WITH_LONG_SLASH_MENU = JSON.stringify({
  id: "dock",
  k: "col",
  c: [
    { id: "dock/slashmenu", k: "slashMenu", p: { index: 0, items: LONG_RE_ITEMS } },
    { id: "dock/editor", k: "editor", p: { role: "omo.composer", text: "/re", cursor: 3 } },
  ],
});

const FILTERED_RE_ITEMS = LONG_RE_ITEMS.slice(1);

const LONG_SCRIPT = [
  "stty -echo -icanon min 1",
  HELLO,
  `printf '\\033_dsp;o;{"id":"s1","mode":"inline","title":"omo","role":"omo.session"}\\033\\\\'`,
  frame(
    1,
    `[["add","main","s1",null,{"id":"main","k":"col","c":[]}],["add","dock","s1",null,${DOCK_WITH_LONG_SLASH_MENU}]]`,
  ),
  "idx=0; seq=1; buf=''",
  "while IFS= read -rsn1 c; do",
  '  if [ -z "$c" ]; then',
  `    echo "enter-pick-$idx"; seq=$((seq + 1)); printf '\\033_dsp;f;{"sf":"s1","s":%d,"ops":[["del","dock/slashmenu"],["set","dock/editor",{"text":"/rename ","cursor":8}]]}\\033\\\\' "$seq"; buf=''`,
  "    continue",
  "  fi",
  '  buf="$buf$c"; [ "${#buf}" -gt 400 ] && buf="${buf:200}"',
  '  case "$buf" in',
  `    *$'\x1b[B') idx=$(( (idx + 1) % ${LONG_RE_ITEMS.length} )); seq=$((seq + 1)); printf '\\033_dsp;f;{"sf":"s1","s":%d,"ops":[["set","dock/slashmenu",{"index":%d}]]}\\033\\\\' "$seq" "$idx"; buf='' ;;`,
  `    *!) idx=0; seq=$((seq + 1)); printf '\\033_dsp;f;{"sf":"s1","s":%d,"ops":[["set","dock/slashmenu",{"index":0,"items":${JSON.stringify(FILTERED_RE_ITEMS)}}]]}\\033\\\\' "$seq"; buf='' ;;`,
  `    *@) idx=0; seq=$((seq + 1)); printf '\\033_dsp;f;{"sf":"s1","s":%d,"ops":[["set","dock/slashmenu",{"index":0,"items":${JSON.stringify(LONG_RE_ITEMS)}}]]}\\033\\\\' "$seq"; buf='' ;;`,
  `    *'"ev":"pick"'*'"index":11'*) echo "click-pick-11"; buf='' ;;`,
  "  esac",
  "done",
];

test("a slash menu with more than 8 matches scrolls to reveal /rename on 8 ArrowDown presses, Enter inserts it, and wheel/touch scroll reaches later entries", async ({
  page,
}) => {
  await page.addInitScript((key) => localStorage.setItem(key, "on"), SETTING);
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  const path = test.info().outputPath("slash-menu-scroll.sh");
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${LONG_SCRIPT.join("\n")}\n`);
  await terminal.getByRole("textbox").focus();
  await page.keyboard.type(`bash ${path}`);
  await page.keyboard.press("Enter");

  const surface = page.locator("[data-dsp-surface]");
  const menu = surface.getByRole("listbox", { name: "Slash commands" });
  await expect(menu).toBeVisible({ timeout: 20_000 });

  const scrollMetrics = await menu.evaluate((el) => {
    const style = getComputedStyle(el);
    return {
      overflowY: style.overflowY,
      touchAction: style.touchAction,
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight,
    };
  });
  expect(scrollMetrics.overflowY).toBe("auto");
  expect(scrollMetrics.scrollHeight).toBeGreaterThan(scrollMetrics.clientHeight);

  // Wheel scrolling reaches entries past the 8th (12th item: /tree)
  const menuBox = await menu.boundingBox();
  if (menuBox === null) throw new Error("slash menu has no bounding box");
  await page.mouse.move(menuBox.x + menuBox.width / 2, menuBox.y + menuBox.height / 2);
  await page.mouse.wheel(0, 600);
  const treeOption = menu.getByRole("option", { name: /tree/ });
  // WebKit scrolls there over some frames.
  await expect
    .poll(
      async () => {
        const treeBox = await treeOption.boundingBox();
        return treeBox === null ? Number.POSITIVE_INFINITY : treeBox.y + treeBox.height;
      },
      { timeout: 5_000 },
    )
    .toBeLessThanOrEqual(menuBox.y + menuBox.height + 2);
  expect(await menu.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  await treeOption.click();
  await expect(terminal).toContainText("click-pick-11", { timeout: 10_000 });

  // While scrolled down with index 0 off-screen above, filtering the items brings the highlighted row 0 back into view
  await terminal.getByRole("textbox").focus();
  await page.keyboard.press("!");
  const filteredFirst = menu.getByRole("option", { name: /recompile/ });
  await expect(filteredFirst).toHaveAttribute("aria-selected", "true", { timeout: 10_000 });
  await expect
    .poll(
      async () => {
        const listRect = await menu.boundingBox();
        const optRect = await filteredFirst.boundingBox();
        if (listRect === null || optRect === null) return false;
        return optRect.y >= listRect.y - 1 && optRect.y + optRect.height <= listRect.y + listRect.height + 1;
      },
      { timeout: 5_000 },
    )
    .toBe(true);

  // Restore full 12-item list, then press ArrowDown 8 times to highlight and scroll /rename (9th item) into view
  await page.keyboard.press("@");
  await expect(menu.getByRole("option", { name: /reasoning/ })).toHaveAttribute("aria-selected", "true", {
    timeout: 10_000,
  });
  await Array.from({ length: 8 }).reduce<Promise<void>>(
    (chain) => chain.then(() => page.keyboard.press("ArrowDown")),
    Promise.resolve(),
  );

  const renameOption = menu.getByRole("option", { name: /rename/ });
  await expect(renameOption).toHaveAttribute("aria-selected", "true", { timeout: 10_000 });
  await expect(renameOption).toHaveAttribute("aria-setsize", String(LONG_RE_ITEMS.length));
  await expect(renameOption).toHaveAttribute("aria-posinset", "9");
  await expect
    .poll(
      async () => {
        const listRect = await menu.boundingBox();
        const optRect = await renameOption.boundingBox();
        if (listRect === null || optRect === null) return false;
        return optRect.y >= listRect.y - 1 && optRect.y + optRect.height <= listRect.y + listRect.height + 1;
      },
      { timeout: 5_000 },
    )
    .toBe(true);

  await page.keyboard.press("Enter");
  await expect(menu).toBeHidden({ timeout: 10_000 });
  await expect(surface.getByRole("textbox")).toContainText("/rename ", { timeout: 10_000 });
  await expect(terminal).toContainText("enter-pick-8", { timeout: 10_000 });
});

test.describe("on a phone", () => {
  test.use(PHONE);

  test("each slash-menu row is at least 44 px tall, a touch target, and the last match is reached by scrolling (#4682)", async ({
    page,
  }) => {
    await page.addInitScript((key) => localStorage.setItem(key, "on"), SETTING);
    const terminal = await openPhoneTerminal(page);
    const path = test.info().outputPath("slash-menu-phone.sh");
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, `${LONG_SCRIPT.join("\n")}\n`);
    await page.keyboard.type(`bash ${path}`);
    await page.keyboard.press("Enter");
    const menu = page.locator("[data-dsp-surface]").getByRole("listbox", { name: "Slash commands" });
    await expect(menu).toBeVisible({ timeout: 20_000 });
    expect(await page.evaluate(() => matchMedia("(pointer: coarse)").matches), "the viewport is a coarse pointer").toBe(
      true,
    );
    const rows = menu.getByRole("option");
    await expect
      .poll(() => rows.evaluateAll((all) => Math.min(...all.map((row) => row.getBoundingClientRect().height))))
      .toBeGreaterThanOrEqual(44);
    // The rows are placed by a measured height: none lies over the next one.
    const gaps = await rows.evaluateAll((all) => {
      const boxes = all.map((row) => row.getBoundingClientRect()).toSorted((a, b) => a.top - b.top);
      return boxes.slice(1).map((box, at) => box.top - (boxes[at]?.bottom ?? 0));
    });
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(0);

    await menu.evaluate((list) => list.scrollTo(0, list.scrollHeight));
    const last = menu.getByRole("option", { name: /tree/ });
    await expect(last).toBeInViewport({ ratio: 1 });
    await last.tap();
    await expect(terminal).toContainText("click-pick-11", { timeout: 10_000 });
    // The keyboard stays, so typing goes on after the pick.
    await expect(phoneKey(page, "Hide keyboard")).toBeVisible();
  });
});
