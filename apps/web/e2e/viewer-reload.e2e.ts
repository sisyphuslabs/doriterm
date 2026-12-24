// A viewer's Reload button reads its file again in place: the new bytes show where the old ones were, and what the
// person set up stays as it was (the scroll of a text file, an image's zoom, a PDF's page and its find).
import { devices, type Locator, type Page } from "@playwright/test";
import { mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { endAgent, startAgent } from "./agents.ts";
import { setCoreDoc } from "./core-doc.ts";
import { expect, openNewTerminal, test } from "./fixtures.ts";
import { seedSpaces } from "./layout-doc.ts";
import { commandModifier } from "./platform-keys.ts";
import { ctrlClickRow, heroPng, specPdf } from "./viewer-files.ts";

test.use({ serviceWorkers: "block" });

const steps = (changed: number | null): string =>
  Array.from({ length: 200 }, (_, at) =>
    at === changed ? `export const step${at} = "reloaded";` : `export const step${at} = ${at};`,
  ).join("\n");

/** Forty lines whose first `needles` hold the word a search looks for. */
const notes = (needles: number): string =>
  Array.from({ length: 40 }, (_, at) =>
    at < needles ? `// needle ${at + 1}` : `export const line${at} = ${at};`,
  ).join("\n");

/** Opens `file` in its viewer pane the way a person does, by Cmd/Ctrl+clicking the path a terminal printed. */
async function openViewer(page: Page, path: string, name: string, mark: string): Promise<Locator> {
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  await terminal.getByRole("textbox").focus();
  await page.keyboard.type(`echo '${mark} ${path}'`);
  await page.keyboard.press("Enter");
  await ctrlClickRow(page, terminal, new RegExp(`^${mark} /`), 4);
  return page.getByRole("region", { name: `${name} viewer` });
}

test("Reload shows a text file's new lines where the old ones were, at the same scroll", async ({ page }, info) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "viewer-reload-")));
  const path = join(dir, "steps.ts");
  writeFileSync(path, steps(null));
  await page.setViewportSize({ width: 1440, height: 900 });
  const viewer = await openViewer(page, path, "steps.ts", "R");
  const text = viewer.locator('[data-slot="viewer-text"]');
  await expect(text).toContainText("step0", { timeout: 15_000 });
  const scrolled = await text.evaluate((root) => {
    const element = [...root.querySelectorAll<HTMLElement>("*")].find(
      (each) => each.scrollHeight > each.clientHeight + 100 && getComputedStyle(each).overflowY !== "visible",
    );
    if (element === undefined) throw new Error("no scrolling element in the text viewer");
    element.dataset["reloadScroller"] = "";
    element.scrollTop = Math.round(element.scrollHeight * 0.7);
    return element.scrollTop;
  });
  await expect(text).toContainText("step140 = 140");
  writeFileSync(path, steps(140));
  await page.screenshot({ path: info.outputPath("text-edited-1440.png") });

  await viewer.getByRole("button", { name: "Reload" }).click();
  await expect(text).toContainText('step140 = "reloaded"');
  await expect(text.getByRole("status")).toHaveCount(0);
  const after = await text.locator("[data-reload-scroller]").evaluate((element) => element.scrollTop);
  expect(Math.abs(after - scrolled)).toBeLessThanOrEqual(2);
  await page.screenshot({ path: info.outputPath("text-reloaded-1440.png") });
});

test("Reload keeps the scroll the person left over the line an agent opened the file at", async ({ page }) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "viewer-reload-")));
  const path = join(dir, "steps.ts");
  writeFileSync(path, steps(null));
  const props = { path, scroll: { line: 150 } };
  setCoreDoc("herdr-app", {
    spaces: [
      {
        id: "spc-steps",
        name: "steps",
        folder: "",
        tabs: [
          {
            id: "tb-steps",
            name: "steps.ts",
            root: {
              id: "s-steps",
              type: "row",
              children: [{ id: "p-steps", type: "block", content: { mod: "doriterm.file", props } }],
            },
          },
        ],
      },
    ],
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const viewer = page.getByRole("region", { name: "steps.ts viewer" });
  await expect(viewer.locator('[data-column-number="150"]')).toBeInViewport({ timeout: 15_000 });
  await viewer.locator('[data-slot="viewer-text"]').evaluate((root) => {
    for (const each of root.querySelectorAll<HTMLElement>("*")) if (each.scrollTop > 0) each.scrollTop = 0;
  });
  await expect(viewer.locator('[data-column-number="1"]')).toBeInViewport();

  writeFileSync(path, steps(2));
  await viewer.getByRole("button", { name: "Reload" }).click();
  await expect(viewer.locator('[data-slot="viewer-text"]')).toContainText('step2 = "reloaded"');
  await expect(viewer.locator('[data-column-number="1"]')).toBeInViewport();
  await expect(viewer.locator('[data-column-number="150"]')).not.toBeInViewport();
});

test("Reload keeps a search the person opened, with its words, and finds them in the new text", async ({ page }) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "viewer-reload-")));
  const path = join(dir, "notes.ts");
  writeFileSync(path, notes(2));
  await page.setViewportSize({ width: 1440, height: 900 });
  const viewer = await openViewer(page, path, "notes.ts", "N");
  const text = viewer.locator('[data-slot="viewer-text"]');
  await expect(text).toContainText("needle 2", { timeout: 15_000 });
  await text.getByText("line10").click();
  const mod = (await commandModifier(page)) === "super" ? "Meta" : "Control";
  await page.keyboard.press(`${mod}+f`);
  const search = viewer.getByRole("textbox", { name: "Search" });
  await expect(search).toBeFocused();
  await page.keyboard.type("needle");
  const found = viewer.locator("[data-matches]");
  await expect(found).toHaveText(/\/\s*2$|of 2$/);

  writeFileSync(path, notes(3));
  await viewer.getByRole("button", { name: "Reload" }).click();
  await expect(text).toContainText("needle 3");
  await expect(search).toHaveValue("needle");
  await expect(found).toHaveText(/\/\s*3$|of 3$/);
});

test("Reload of an image keeps its zoom and reads its new size", async ({ page }) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "viewer-reload-")));
  const path = join(dir, "hero.png");
  writeFileSync(path, heroPng(64, 32));
  await page.setViewportSize({ width: 1440, height: 900 });
  const viewer = await openViewer(page, path, "hero.png", "I");
  const meta = viewer.locator('[data-slot="viewer-meta"]');
  await expect(meta).toContainText("64 × 32", { timeout: 15_000 });
  await viewer.locator('[data-slot="viewer-image"]').focus();
  const mod = (await commandModifier(page)) === "super" ? "Meta" : "Control";
  await page.keyboard.press(`${mod}+=`);
  await expect(viewer.getByRole("button", { name: /^Zoom 125%/ })).toBeVisible();

  writeFileSync(path, heroPng(80, 40));
  await viewer.getByRole("button", { name: "Reload" }).click();
  await expect(meta).toContainText("80 × 40");
  await expect(viewer.getByRole("button", { name: /^Zoom 125%/ })).toBeVisible();
  await expect(viewer.getByRole("button", { name: "Fit" })).toHaveAttribute("aria-pressed", "false");
});

test("Reload of a PDF opens it again at the page and zoom its pane saved, with Find closed", async ({ page }) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "viewer-reload-")));
  const path = join(dir, "spec.pdf");
  writeFileSync(path, specPdf(3));
  await page.setViewportSize({ width: 1440, height: 900 });
  const viewer = await openViewer(page, path, "spec.pdf", "P");
  const meta = viewer.locator('[data-slot="viewer-meta"]');
  await expect(meta).toHaveText("Page 1 of 3", { timeout: 15_000 });
  await expect(viewer.locator('[data-page="1"]')).toHaveAttribute("aria-busy", "false", { timeout: 15_000 });
  const sheetWidth = () => viewer.locator('[data-page="1"]').evaluate((sheet) => sheet.getBoundingClientRect().width);
  const fitted = await sheetWidth();
  await viewer.locator('[data-slot="viewer-pdf"]').focus();
  await page.keyboard.press("PageDown");
  await expect(meta).toHaveText("Page 2 of 3");
  const mod = (await commandModifier(page)) === "super" ? "Meta" : "Control";
  await page.keyboard.press(`${mod}+=`);
  await expect.poll(sheetWidth).toBeGreaterThan(fitted * 1.1);
  const zoomed = await sheetWidth();
  await viewer.getByRole("button", { name: "Find in PDF" }).click();
  await expect(viewer.getByRole("searchbox")).toBeVisible();

  writeFileSync(path, specPdf(4));
  await viewer.getByRole("button", { name: "Reload" }).click();
  await expect(meta).toHaveText("Page 2 of 4", { timeout: 15_000 });
  await expect(viewer.locator('[data-page="1"]')).toHaveAttribute("aria-busy", "false", { timeout: 15_000 });
  await expect.poll(sheetWidth).toBeCloseTo(zoomed, 0);
  // The page shown, not only the page named: the sheet of page 2 is on screen.
  await expect(viewer.locator('[data-page="2"]')).toBeInViewport();
  await expect(viewer.getByRole("searchbox")).toHaveCount(0);
  await expect(viewer.getByRole("alert")).toHaveCount(0);
});

test("a PDF opened at the page its pane saved shows that page, not the first one", async ({ page }) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "viewer-reload-")));
  const path = join(dir, "spec.pdf");
  writeFileSync(path, specPdf(3));
  const props = { path, page: 2 };
  setCoreDoc("herdr-app", {
    spaces: [
      {
        id: "spc-spec",
        name: "spec",
        folder: "",
        tabs: [
          {
            id: "tb-spec",
            name: "spec.pdf",
            root: {
              id: "s-spec",
              type: "row",
              children: [{ id: "p-spec", type: "block", content: { mod: "doriterm.pdf", props } }],
            },
          },
        ],
      },
    ],
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const viewer = page.getByRole("region", { name: "spec.pdf viewer" });
  await expect(viewer.locator('[data-slot="viewer-meta"]')).toHaveText("Page 2 of 3", { timeout: 15_000 });
  await expect(viewer.locator('[data-page="2"]')).toHaveAttribute("aria-busy", "false", { timeout: 15_000 });
  await expect(viewer.locator('[data-page="2"]')).toBeInViewport();
});

test.describe("phone", () => {
  const { defaultBrowserType: _engine, ...phone } = devices["iPhone 14"];
  test.use({ ...phone, viewport: { width: 390, height: 844 } });

  test("a file's own screen on the phone has Reload, and it shows the new text", async ({ page }, info) => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), "viewer-reload-")));
    writeFileSync(join(dir, "notes.md"), "# Notes\n\nThe build is waiting.\n");
    const agent = startAgent("host", "reloadagent", "idle", "notes");
    seedSpaces([
      { id: "spc-notes", name: "notes", folder: dir, tabs: [{ id: "tb-notes", name: "", terminal: agent }] },
    ]);
    try {
      await page.goto("/?v=spaces");
      await page
        .getByRole("main")
        .getByRole("button", { name: /^notes\b/ })
        .first()
        .click({ timeout: 20_000 });
      const space = new URL(page.url()).searchParams.get("s") ?? "";
      await page.goto(`/?v=spaces&s=${encodeURIComponent(space)}&fd=%2F&f=notes.md`);
      const viewer = page.getByRole("region", { name: "notes.md viewer" });
      await expect(viewer.locator('[data-slot="viewer-markdown"]')).toContainText("The build is waiting.", {
        timeout: 20_000,
      });
      writeFileSync(join(dir, "notes.md"), "# Notes\n\nThe build passed.\n");
      await page.screenshot({ path: info.outputPath("phone-edited-390.png") });
      await viewer.getByRole("button", { name: "Reload" }).click();
      await expect(viewer.locator('[data-slot="viewer-markdown"]')).toContainText("The build passed.");
      const reload = await viewer.getByRole("button", { name: "Reload" }).boundingBox();
      expect(reload !== null && Math.round(Math.min(reload.width, reload.height)) >= 24).toBe(true);
      await page.screenshot({ path: info.outputPath("phone-reloaded-390.png") });
    } finally {
      endAgent("host", agent);
    }
  });
});
