import type { Locator, Page } from "@playwright/test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { expect, openNewTerminal, test } from "./fixtures.ts";
import { getCoreDoc } from "./core-doc.ts";
import { routeHcSocket } from "./hc-socket.ts";
import { LAYOUT_DOC } from "./layout-doc.ts";
import { commandModifier } from "./platform-keys.ts";

test.use({ serviceWorkers: "block" });

const DEPLOY = "export const steps = [\n  'build',\n  'third line of deploy',\n  'ship',\n];\n";

/** A repo folder with src/deploy.ts, and a terminal whose working folder the core reports as that folder (#3205). */
async function terminalInRepo(
  page: Page,
): Promise<{ readonly terminal: Locator; readonly mod: string; readonly repo: string }> {
  // The e2e core runs on this machine, so a file written here is the terminal's machine's file.
  const repo = mkdtempSync(join(tmpdir(), "relrepo-"));
  mkdirSync(join(repo, "src"));
  writeFileSync(join(repo, "src", "deploy.ts"), DEPLOY);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  await terminal.getByRole("textbox").focus();
  await page.keyboard.type(`cd ${repo}`);
  await page.keyboard.press("Enter");
  // The pane is titled from the folder the core reports, the same field relative links resolve from.
  await expect(page.getByRole("region", { name: new RegExp(`· ${basename(repo)} terminal$`) })).toBeVisible({
    timeout: 15_000,
  });
  const mod = (await commandModifier(page)) === "super" ? "Meta" : "Control";
  return { terminal, mod, repo };
}

/** The `scroll` of the saved viewer pane showing `path`, wherever the layout document holds it. */
function viewerScroll(path: string): unknown {
  const pending: unknown[] = [getCoreDoc(LAYOUT_DOC)];
  while (pending.length > 0) {
    const node = pending.pop();
    if (typeof node !== "object" || node === null) continue;
    const props: unknown = "props" in node ? node.props : undefined;
    if (typeof props === "object" && props !== null && "path" in props && props.path === path)
      return "scroll" in props ? props.scroll : null;
    pending.push(...Object.values(node));
  }
  return undefined;
}

async function cellPoint(terminal: Locator, text: RegExp, col: number): Promise<{ x: number; y: number }> {
  const row = terminal.locator(".term-row:not(.term-scrollback-row)").filter({ hasText: text }).last();
  await expect(row).toBeVisible({ timeout: 15_000 });
  const box = await row.boundingBox();
  const cell = await terminal.evaluate((element) =>
    parseFloat(getComputedStyle(element).getPropertyValue("--term-cell-width")),
  );
  if (box === null) throw new Error("the row has no box");
  return { x: box.x + (col + 0.5) * cell, y: box.y + box.height / 2 };
}

async function run(page: Page, line: string): Promise<void> {
  await page.keyboard.type(line);
  await page.keyboard.press("Enter");
}

test("a relative path printed in a repo terminal is a link that opens the file (#3205)", async ({ page }, info) => {
  const { terminal, mod } = await terminalInRepo(page);
  await run(page, "echo 'R src/deploy.ts'");
  const at = await cellPoint(terminal, /^R src/, 4);
  await page.keyboard.down(mod);
  await page.mouse.move(at.x, at.y);
  await expect(page.locator("[data-link-underline]")).toHaveCount(1, { timeout: 15_000 });
  await page.screenshot({ path: info.outputPath("relative-link-hover-1440.png") });
  await page.mouse.click(at.x, at.y);
  await page.keyboard.up(mod);
  const viewer = page.getByRole("region", { name: "deploy.ts viewer" });
  await expect(viewer.locator('[data-slot="viewer-text"]')).toContainText("third line of deploy", { timeout: 15_000 });
  await page.screenshot({ path: info.outputPath("relative-link-viewer-1440.png") });
});

test("a word that names no file is never underlined nor opened (#3205)", async ({ page }) => {
  // The core's answer to the check of the missing file, watched from before the page asks.
  let asked: string | undefined;
  const { promise: answer, resolve: answered } = Promise.withResolvers<void>();
  await routeHcSocket(page, {
    sent: (frame) => {
      if (frame.includes('"method":"machine.exec"') && frame.includes("/nosuchfile.ts"))
        asked = /"id":(\d+)/u.exec(frame)?.[1];
    },
    received: (frame) => {
      if (asked !== undefined && new RegExp(`"id":${asked}[,}]`, "u").test(frame)) answered();
    },
  });
  const { terminal, mod } = await terminalInRepo(page);
  await run(page, "echo 'N nosuchfile.ts src/deploy.ts'");
  const missing = await cellPoint(terminal, /^N nosuch/, 4);
  const real = await cellPoint(terminal, /^N nosuch/, 20);
  await page.keyboard.down(mod);
  await page.mouse.move(missing.x, missing.y);
  await answer;
  await expect(page.locator("[data-link-underline]")).toHaveCount(0);
  await page.mouse.move(real.x, real.y);
  await expect(page.locator("[data-link-underline]")).toHaveCount(1, { timeout: 15_000 });
  await page.mouse.move(missing.x, missing.y);
  await expect(page.locator("[data-link-underline]")).toHaveCount(0);
  await page.mouse.click(missing.x, missing.y);
  await page.keyboard.up(mod);
  await expect(page.getByRole("region", { name: "nosuchfile.ts viewer" })).toHaveCount(0);
});

test("path:line opens the file it names, at that line (#3205)", async ({ page }) => {
  const { terminal, mod, repo } = await terminalInRepo(page);
  await run(page, "echo 'L src/deploy.ts:3'");
  const at = await cellPoint(terminal, /^L src/, 4);
  await page.keyboard.down(mod);
  await page.mouse.move(at.x, at.y);
  const underline = page.locator("[data-link-underline]");
  await expect(underline).toHaveCount(1, { timeout: 15_000 });
  // The underline covers the place too: "src/deploy.ts:3" is 15 cells.
  const cell = await terminal.evaluate((element) =>
    parseFloat(getComputedStyle(element).getPropertyValue("--term-cell-width")),
  );
  await expect.poll(async () => Math.round(((await underline.boundingBox())?.width ?? 0) / cell)).toBe(15);
  await page.mouse.click(at.x, at.y);
  await page.keyboard.up(mod);
  const viewer = page.getByRole("region", { name: "deploy.ts viewer" });
  await expect(viewer.locator('[data-slot="viewer-text"]')).toContainText("third line of deploy", { timeout: 15_000 });
  // The line goes in the viewer's own state (the panel contract's `scroll.line`), where the viewer and agents read it.
  await expect.poll(() => viewerScroll(join(repo, "src", "deploy.ts")), { timeout: 15_000 }).toEqual({ line: 3 });
});

test("a path:line link far down a file shows that line in the code viewer and marks it (#3205)", async ({ page }) => {
  const { terminal, mod, repo } = await terminalInRepo(page);
  const lines = Array.from({ length: 400 }, (_, at) => `export const step${at + 1} = ${at + 1};`);
  writeFileSync(join(repo, "src", "long.ts"), lines.join("\n"));
  await run(page, "echo 'J src/long.ts:250'");
  const at = await cellPoint(terminal, /^J src/, 4);
  await page.keyboard.down(mod);
  await page.mouse.move(at.x, at.y);
  await expect(page.locator("[data-link-underline]")).toHaveCount(1, { timeout: 15_000 });
  await page.mouse.click(at.x, at.y);
  await page.keyboard.up(mod);
  const viewer = page.getByRole("region", { name: "long.ts viewer" });
  const row = viewer.locator('[data-column-number="250"]');
  await expect(row).toBeInViewport({ timeout: 15_000 });
  await expect(viewer.locator('[data-column-number="1"]')).not.toBeInViewport();
  // The mark is on line 250 itself: a marked element sits on that row while the mark lasts.
  await expect
    .poll(async () => {
      const target = await row.boundingBox();
      const marks = await viewer.locator("[data-selected-line]").all();
      const boxes = await Promise.all(marks.map((mark) => mark.boundingBox()));
      return boxes.some(
        (box) => target !== null && box !== null && box.y < target.y + target.height && box.y + box.height > target.y,
      );
    })
    .toBe(true);
});
