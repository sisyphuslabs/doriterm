// A narrow dock/bar used to squeeze its sub-rows instead of wrapping them: a long stat's text broke mid-word across
// two lines (observed: "latency 1,234 millisec" / "onds"), instead of the whole stat moving to a new line.
import { devices } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";

const { defaultBrowserType: _engine, ...phone } = devices["iPhone 14"];
test.use({ ...phone, viewport: { width: 390, height: 844 }, serviceWorkers: "block" });

const SETTING = "doriface.terminal.native-surfaces";
const HELLO = `printf '\\033_dsp;q;{"q":"hello","v":[1],"app":"omo"}\\033\\\\\\033[c'`;
const frame = (seq: number, ops: string): string => `printf '\\033_dsp;f;{"sf":"s1","s":${seq},"ops":${ops}}\\033\\\\'`;

// Mirrors extensions/doriterm-dsp/index.ts's own dock/bar/badges+pick+stats structure (stat() = a row of an icon and
// a text node), with labels long enough that their combined width exceeds a 390px phone's content area.
const LONG_TPS = "123,456,789 tokens per second running";
const LONG_CACHE = "prompt cache 98.7 percent hit rate";
const LONG_LATENCY = "round trip latency 1,234 milliseconds";
const LONG_COST = "$123,456,789.01 total spent today";
const statRow = (id: string, text: string): string =>
  `{"id":"${id}","k":"row","c":[{"id":"${id}/i","k":"icon","p":{"name":"running","tone":"dim"}},{"id":"${id}/t","k":"text","p":{"text":"${text}","tone":"dim"}}]}`;

const DOCK_WITH_LONG_STATS = JSON.stringify({
  id: "dock",
  k: "col",
  c: [
    {
      id: "dock/bar",
      k: "row",
      p: { wrap: true },
      c: [
        { id: "dock/bar/badges", k: "row", p: { wrap: true }, c: [] },
        { id: "dock/bar/pick", k: "row", p: { wrap: true }, c: [] },
        {
          id: "dock/bar/stats",
          k: "row",
          p: { wrap: true },
          c: [
            JSON.parse(statRow("dock/bar/tps", LONG_TPS)),
            JSON.parse(statRow("dock/bar/cache", LONG_CACHE)),
            JSON.parse(statRow("dock/bar/latency", LONG_LATENCY)),
            JSON.parse(statRow("dock/bar/cost", LONG_COST)),
          ],
        },
      ],
    },
  ],
});

const DRAWS_LONG_STATS = [
  "stty -echo -icanon min 1",
  HELLO,
  `printf '\\033_dsp;o;{"id":"s1","mode":"inline","title":"omo","role":"omo.session"}\\033\\\\'`,
  frame(
    1,
    `[["add","main","s1",null,{"id":"main","k":"col","c":[]}],["add","dock","s1",null,${DOCK_WITH_LONG_STATS}]]`,
  ),
  "cat",
];

// openNewTerminal (fixtures.ts) reads the desktop footer's terminal count, which the phone layout does not render;
// a phone opens a terminal from its banner's own "New tab" button instead (matches openPhoneTerminal's own path).
async function start(page: Page, program: readonly string[], name: string) {
  await page.addInitScript((key) => localStorage.setItem(key, "on"), SETTING);
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Agents" })).toBeVisible({ timeout: 20_000 });
  await page.getByRole("banner").getByRole("button", { name: "New tab" }).click();
  const terminal = page.locator("[data-terminal]");
  await expect(terminal).toContainText("$", { timeout: 15_000 });
  const path = test.info().outputPath(`${name}.sh`);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${program.join("\n")}\n`);
  await terminal.click();
  await page.keyboard.type(`bash ${path}`);
  await page.keyboard.press("Enter");
  return terminal;
}

/**
 * The span itself is a flex item, so it computes to display:block (CSS flex items never stay inline) and its own
 * getClientRects() is always a single box regardless of how many visual lines its text wraps onto inside that box.
 * A Range over the text node's own content does fragment per visual line, which is what actually detects a wrap.
 */
function textLines(page: Page, text: string) {
  return page.getByText(text, { exact: true }).evaluate((el) => {
    const node = [...el.childNodes].find((child) => child.nodeType === Node.TEXT_NODE);
    if (node === undefined) return -1;
    const range = document.createRange();
    range.selectNodeContents(node);
    return range.getClientRects().length;
  });
}

test("a long dock stat at a phone width moves whole to a new line instead of breaking its own text mid-word", async ({
  page,
}) => {
  await start(page, DRAWS_LONG_STATS, "dock-bar-wrap");
  const labels = [LONG_TPS, LONG_CACHE, LONG_LATENCY, LONG_COST];
  await Promise.all(
    labels.map((label) => expect(page.getByText(label, { exact: true })).toBeVisible({ timeout: 20_000 })),
  );

  await expect(async () => {
    const lines = await Promise.all(labels.map((label) => textLines(page, label)));
    for (const count of lines) expect(count).toBe(1);
  }).toPass({ timeout: 20_000 });

  await page.screenshot({ path: test.info().outputPath("dock-bar-wrap.png") });
});
