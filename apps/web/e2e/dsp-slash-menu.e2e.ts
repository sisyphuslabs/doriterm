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
  await expect.poll(() => menu.evaluate((el) => el.scrollTop), { timeout: 5_000 }).toBeGreaterThan(0);

  const treeOption = menu.getByRole("option", { name: /tree/ });
  const treeBox = await treeOption.boundingBox();
  if (treeBox === null) throw new Error("tree option has no bounding box");
  expect(treeBox.y + treeBox.height).toBeLessThanOrEqual(menuBox.y + menuBox.height + 2);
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

/**
 * A program that answers as the extension does: its position, the last marker and the arrows since. From the third arrow
 * after a marker it moves by two, so its position and the browser's own come apart.
 */
const MARKING_AGENT = String.raw`
const out = (verb, body) => process.stdout.write("\x1b_dsp;" + verb + ";" + JSON.stringify(body) + "\x1b\\");
const items = ["reload", "rename", "resume", "share", "tree", "undo"].map((name) => ({ name, description: name }));
let seq = 0, open = false, index = 0, mark = 0, moves = 0, buffer = "";
const frame = (ops) => out("f", { sf: "s1", s: ++seq, ops });
const answer = () => frame([["set", "dock/slashmenu", { index, mark, moves }]]);
process.stdin.setRawMode(true);
// As omo does, when told so: the program hears each key's press, repeat and release.
if (process.argv[2] === "events") process.stdout.write("\x1b[>7u");
out("q", { q: "hello", v: [1], app: "omo" });
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  for (;;) {
    const key = /^(?:\x1b_dsp;(.);(.*?)\x1b\\|\x1b\[[AB]|\x1b\[[\d;:]+[A-Za-z~]|[^\x1b])/s.exec(buffer);
    if (key === null) return;
    buffer = buffer.slice(key[0].length);
    if (key[1] === "r") {
      out("o", { id: "s1", mode: "inline", title: "omo", role: "omo.session" });
      frame([
        ["add", "main", "s1", null, { id: "main", k: "col", c: [] }],
        ["add", "dock", "s1", null, { id: "dock", k: "col", c: [{ id: "dock/editor", k: "editor", p: { role: "omo.composer", text: "", cursor: 0 } }] }],
      ]);
    } else if (key[1] === "e") {
      const event = JSON.parse(key[2]);
      if (event.ev === "mark") { mark = event.n; moves = 0; if (open) answer(); }
    } else if (key[0] === "/") {
      open = true;
      index = 0;
      frame([["add", "dock/slashmenu", "dock", "dock/editor", { id: "dock/slashmenu", k: "slashMenu", p: { items, index, mark, moves } }]]);
    } else if (key[0] === "\x1b[A" || key[0] === "\x1b[B") {
      moves += 1;
      index = (index + (key[0] === "\x1b[A" ? items.length - 1 : 1) + (moves > 2 ? 1 : 0)) % items.length;
      answer();
    } else if (key[0] === "\r" && open) {
      open = false;
      frame([["del", "dock/slashmenu"], ["set", "dock/editor", { text: "/" + items[index].name + " ", cursor: 1 }]]);
    }
  }
});
`;
const ONE_WAY_MS = 400;
/** The answer to a marker, not the frame that opens the menu: that one still names the marker before. */
const ANSWERED_MARK = /"set","dock\/slashmenu",\{[^}]*"mark":[1-9]/;

for (const [told, events] of [
  ["", ""],
  [", also for a program told of each key's release", " events"],
] as const)
  test(`over a slow link the highlight moves at once, Enter takes it unanswered, and the program's position wins (#4689)${told}`, async ({
    page,
  }) => {
    await page.addInitScript((key) => localStorage.setItem(key, "on"), SETTING);
    let delay = 0;
    let marked = Promise.withResolvers<void>();
    await page.routeWebSocket(/\/v1\/hc/, (socket) => {
      const server = socket.connectToServer();
      socket.onMessage((message) => void setTimeout(() => server.send(message), delay));
      server.onMessage((message) =>
        setTimeout(() => {
          socket.send(message);
          if (ANSWERED_MARK.test(message.toString())) marked.resolve();
        }, delay),
      );
    });
    await page.goto("/");
    const terminal = await openNewTerminal(page);
    const path = test.info().outputPath("marking-agent.mjs");
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, MARKING_AGENT);
    await terminal.getByRole("textbox").focus();
    await page.keyboard.type(`node ${path}${events}`);
    await page.keyboard.press("Enter");
    const surface = page.locator("[data-dsp-surface]");
    await expect(surface).toBeVisible({ timeout: 20_000 });

    delay = ONE_WAY_MS;
    const highlighted = surface.getByRole("option", { selected: true });
    /** Opens the menu and waits for the answer to the marker behind the slash: the first an arrow can be shown on. */
    const openMarked = async (): Promise<void> => {
      marked = Promise.withResolvers<void>();
      await page.keyboard.press("/");
      await marked.promise;
      await expect(highlighted).toContainText("/reload", { timeout: 10_000 });
    };

    await openMarked();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    await expect(highlighted, "shown before any answer can be back").toContainText("/resume", { timeout: ONE_WAY_MS });
    await page.keyboard.press("Enter");
    await expect(surface.getByRole("textbox")).toContainText("/resume ", { timeout: 10_000 });

    await openMarked();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    await expect(highlighted, "the browser's own guess").toContainText("/share", { timeout: ONE_WAY_MS });
    await expect(highlighted, "the program moved by two, and it wins").toContainText("/tree", { timeout: 10_000 });
  });
