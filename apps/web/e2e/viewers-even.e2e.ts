import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { atRest } from "./at-rest.ts";
import { expect, openNewTerminal, test } from "./fixtures.ts";
import { pressShortcut } from "./platform-keys.ts";
import { ctrlClickRow, heroPng, specPdf } from "./viewer-files.ts";

test.use({ serviceWorkers: "block" });

/** Mockup 05: hero.png | spec.pdf opened from Files share the tab evenly, the PDF fits one large page (#3195). */
test("hero.png and spec.pdf opened from Files share the tab evenly, and Fit shows one page at the pane's width (#3195)", async ({
  page,
}, info) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "website-")));
  writeFileSync(join(dir, "hero.png"), heroPng(1600, 900));
  writeFileSync(join(dir, "spec.pdf"), specPdf(12));
  execFileSync("git", ["init", "-q"], { cwd: dir });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: "light" });
  await page.addInitScript(() => localStorage.setItem("doriface.appearance", JSON.stringify({ mode: "system" })));
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  await terminal.getByRole("textbox").focus();
  await page.keyboard.type(`cd '${dir}'`);
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Show inspector" }).click();
  const tree = page.getByRole("tree", { name: `Files in ${basename(dir)}` });
  await expect(tree).toBeVisible({ timeout: 15_000 });

  await tree.getByRole("treeitem", { name: /^hero\.png/ }).click();
  const hero = page.getByRole("region", { name: "hero.png viewer" });
  await expect(hero.getByRole("img", { name: "hero.png" })).toBeVisible({ timeout: 15_000 });
  // The terminal closes under herdr-app's rule (its share to the neighbour it was split from); spec.pdf opened beside
  // hero.png then joins the row and both take a half, as mockup 05 shows (the thirds case is in tree.test.ts).
  await terminal.getByRole("textbox").focus();
  await pressShortcut(page, "pane.close");
  await expect(page.locator("[data-terminal]")).toHaveCount(0, { timeout: 15_000 });
  await hero.getByRole("img", { name: "hero.png" }).click();
  await tree.getByRole("treeitem", { name: /^spec\.pdf/ }).click();
  const spec = page.getByRole("region", { name: "spec.pdf viewer" });
  await expect(spec.locator('[data-page="1"]')).toHaveAttribute("aria-busy", "false", { timeout: 15_000 });
  // hero.png's pane keeps its old width until its move to a half has ended (pane-motion.ts).
  await atRest(page);
  const halves = await page
    .locator("[role=tabpanel]:not([hidden]) [data-slot=viewer]")
    .evaluateAll((all) => all.map((each) => each.getBoundingClientRect().width));
  expect(halves).toHaveLength(2);
  expect(Math.abs((halves[0] ?? 0) - (halves[1] ?? 0))).toBeLessThan(4);

  const meta = spec.locator('[data-slot="viewer-meta"]');
  await expect(meta).toHaveText("Page 1 of 12");
  const label = await meta.evaluate((element) => [element.scrollWidth, element.clientWidth]);
  expect(label[0]).toBeLessThanOrEqual(label[1] ?? 0);
  const scroller = spec.locator('[data-slot="viewer-pdf"]');
  const inner = await scroller.evaluate((element) => {
    const style = getComputedStyle(element);
    return element.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
  });
  const sheet = (await spec.locator('[data-page="1"] canvas').boundingBox())?.width ?? 0;
  const fit = `pane ${halves.join(" / ")} px, inner ${inner} px, page ${sheet} px, label ${label.join("/")}`;
  info.annotations.push({ type: "pdf-fit", description: fit });
  console.log(`PDF_FIT ${info.project.name} ${fit}`);
  expect(sheet).toBeGreaterThanOrEqual(inner - 1);
  await page.screenshot({ path: info.outputPath("05-image-pdf-viewers-1440-day.png") });
});

test("Files and a Cmd/Ctrl-clicked path open beside the terminal, one viewer per kind in that tab (#3195)", async ({
  page,
}) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "website-")));
  writeFileSync(join(dir, "a.md"), "# A\nfirst file\n");
  writeFileSync(join(dir, "b.md"), "# B\nsecond file\n");
  writeFileSync(join(dir, "hero.png"), heroPng(16, 9));
  execFileSync("git", ["init", "-q"], { cwd: dir });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  await terminal.getByRole("textbox").focus();
  await page.keyboard.type(`cd '${dir}'`);
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Show inspector" }).click();
  const tree = page.getByRole("tree", { name: `Files in ${basename(dir)}` });
  await expect(tree).toBeVisible({ timeout: 15_000 });
  const tabs = page.getByRole("tab");
  const tabCount = await tabs.count();
  const viewers = page.locator("[role=tabpanel]:not([hidden]) [data-slot=viewer]");

  await tree.getByRole("treeitem", { name: /^a\.md/ }).click();
  await expect(page.getByRole("region", { name: "a.md viewer" })).toContainText("first file", { timeout: 15_000 });
  await expect(page.locator("[data-terminal]")).toBeVisible();
  await expect(viewers).toHaveCount(1);

  // The same rule from the terminal: the printed path lands in this tab and replaces the text viewer.
  await terminal.getByRole("textbox").focus();
  await page.keyboard.type(`echo 'F ${dir}/b.md'`);
  await page.keyboard.press("Enter");
  await ctrlClickRow(page, terminal, /^F \//, 4);
  await expect(page.getByRole("region", { name: "b.md viewer" })).toContainText("second file", { timeout: 15_000 });
  await expect(page.getByRole("region", { name: "a.md viewer" })).toHaveCount(0);
  await expect(viewers).toHaveCount(1);
  await expect(tabs).toHaveCount(tabCount);

  // Another kind adds its own viewer beside; the same file again only selects it.
  await tree.getByRole("treeitem", { name: /^hero\.png/ }).click();
  await expect(page.getByRole("region", { name: "hero.png viewer" })).toBeVisible({ timeout: 15_000 });
  await expect(viewers).toHaveCount(2);
  await tree.getByRole("treeitem", { name: /^hero\.png/ }).click();
  await expect(viewers).toHaveCount(2);
  await expect(tabs).toHaveCount(tabCount);
});
