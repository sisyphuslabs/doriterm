import type { Locator, Page } from "@playwright/test";
import { atRest } from "./at-rest.ts";
import { expect, openNewTerminal, test } from "./fixtures.ts";
import { importConfig } from "./ghostty-config.ts";
import { key, openPhoneTerminal, PHONE, settledGrid } from "./phone-key-bar.ts";
import { type Cells, drawWithWebgl, type Ink, inkOf } from "./preedit-ink.ts";
import { Touch } from "./touch.ts";

/**
 * A mouse drag selects without moving a glyph (Q: "the glyphs jump diagonally up and then snap back"), and the selection
 * is a solid block as Ghostty draws it ("the block highlight barely shows"). A terminal drawn with WebGL used to hand its
 * rows to the DOM's text at the press and take them back at the next frame after the release: the two rasterizers put
 * a glyph a pixel or so apart and weigh it differently, and the canvas then covered the selection the app paints.
 */

// The measured row sits well above the pressed one: a press held on a touch device opens the selection's menu beside it.
const LINES = "printf 'MMMMWWWW gjpqy\\n\\n\\n\\n\\n\\n\\n\\n\\nselect me across here\\n'";
const STILL = "MMMMWWWW";

/**
 * Imports a steady cursor before a desktop test draws with WebGL. A headless browser's WebGL is software GL, from which
 * wterm copies every presented frame back to the terminal's canvas (its GpuContext.flush), and a blinking cursor
 * presents a frame every 500 ms for as long as the terminal has focus: on a loaded runner those copies took the page's
 * main thread for most of the test's budget (#3385). The app never draws with WebGL on a software rasterizer
 * (renderer-choice.ts); only these tests force it, and none of them measures the cursor. A phone's terminal is not
 * focused until a key bar or a finger asks, so its cursor does not blink and its tests need none.
 */
async function steadyCursor(page: Page): Promise<void> {
  await importConfig(page, "cursor-style-blink = false\n");
}

/**
 * Runs a shell line as one inserted text and an Enter. Typed a key at a time, each of the line's seventy-odd echoes is a
 * frame copied back from software GL, which on a loaded runner took 13 s of the test's budget before the drag began (#3385).
 */
async function runLine(page: Page, line: string): Promise<void> {
  await page.keyboard.insertText(line);
  await page.keyboard.press("Enter");
}
const PICKED = "select me across";

/** The cells of `text` at the start of the row that begins with it. */
async function cellsOf(terminal: Locator, text: string): Promise<Cells | null> {
  return terminal.evaluate((element, wanted) => {
    const row = [...element.querySelectorAll(".term-grid .term-row")].findLast((each) =>
      each.textContent?.startsWith(wanted),
    );
    if (row === undefined) return null;
    const box = row.getBoundingClientRect();
    const cell = Number.parseFloat(getComputedStyle(element).getPropertyValue("--term-cell-width"));
    return { x: box.left, y: box.top, width: cell * wanted.length, height: box.height };
  }, text);
}

async function laidOut(terminal: Locator, text: string): Promise<Cells> {
  await expect.poll(() => cellsOf(terminal, text), { timeout: 10_000 }).not.toBeNull();
  const cells = await cellsOf(terminal, text);
  if (cells === null) throw new Error(`no row starts with ${text}`);
  return cells;
}

const frames = (page: Page): Promise<void> =>
  page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));

const gpuCanvas = (terminal: Locator) => terminal.locator("canvas.term-gpu-canvas:not([hidden])");

/** "" when `ink` is where `rest` was, within half a CSS pixel, and as heavy within 3%. */
function moved(rest: Ink, ink: Ink): string {
  const problems: string[] = [];
  if (Math.abs(ink.x - rest.x) > 0.5) problems.push(`x moved ${(ink.x - rest.x).toFixed(2)} px`);
  if (Math.abs(ink.y - rest.y) > 0.5) problems.push(`y moved ${(ink.y - rest.y).toFixed(2)} px`);
  if (Math.abs(ink.mass / rest.mass - 1) > 0.03) problems.push(`ink ${((ink.mass / rest.mass) * 100).toFixed(1)}%`);
  return problems.join("; ");
}

/**
 * Prints the lines, then drags across the second one: the first one's ink must not move at any step. A phone's rows
 * select on a held finger, not a mouse drag, so only a desktop's drag must leave a selection.
 */
async function dragKeepsGlyphs(page: Page, terminal: Locator, selects: boolean): Promise<void> {
  await runLine(page, `clear; ${LINES}`);
  await laidOut(terminal, PICKED);
  await expect(gpuCanvas(terminal)).toHaveCount(1);
  // Measured where the screen comes to rest: a phone's screen still slides in for a moment after it opens.
  await atRest(page);
  const still = await laidOut(terminal, STILL);
  const picked = await laidOut(terminal, PICKED);
  await frames(page);
  const rest = await inkOf(page, still);
  const y = picked.y + picked.height / 2;
  const unmoved = async (after: string): Promise<void> => {
    await frames(page);
    expect(moved(rest, await inkOf(page, still)), `the glyphs after ${after}`).toBe("");
    // The rows stay on the frame that drew them: the DOM's text under it is only for the browser's selection.
    await expect(gpuCanvas(terminal), `the WebGL frame after ${after}`).toHaveCount(1);
  };
  await page.mouse.move(picked.x + 2, y);
  await page.mouse.down();
  await unmoved("pointerdown");
  await page.mouse.move(picked.x + picked.width, y, { steps: 6 });
  await unmoved("the drag");
  await page.mouse.up();
  await unmoved("pointerup");
  if (selects) await expect(terminal.locator(".term-selection-cells > div")).not.toHaveCount(0);
}

test.describe("a drag selects without moving a glyph", () => {
  test.use({ serviceWorkers: "block", deviceScaleFactor: 1 });

  test("desktop 1440, drawn with WebGL", async ({ page }) => {
    await drawWithWebgl(page);
    await steadyCursor(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
    const terminal = await openNewTerminal(page);
    await terminal.click();
    await dragKeepsGlyphs(page, terminal, true);
  });

  test.describe("phone 390", () => {
    test.use({ ...PHONE, deviceScaleFactor: 1 });
    test("drawn with WebGL", async ({ page }) => {
      await drawWithWebgl(page);
      await dragKeepsGlyphs(page, await openPhoneTerminal(page, 390), false);
    });

    test("a held finger's selection is drawn by the WebGL frame as a block", async ({ page, browserName }) => {
      test.skip(browserName !== "chromium", "a finger is sent through CDP");
      await drawWithWebgl(page);
      const terminal = await openPhoneTerminal(page, 390);
      await runLine(page, `clear; ${LINES}`);
      await laidOut(terminal, PICKED);
      // With the keyboard down already, the hold resizes nothing: the grid it selects in is the one it is drawn on.
      await key(page, "Hide keyboard").click();
      await expect(key(page, "Show keyboard")).toBeVisible();
      await settledGrid(page, terminal);
      const still = await laidOut(terminal, STILL);
      const picked = await laidOut(terminal, PICKED);
      const plain = await ground(page, still);
      const at = { x: picked.x + 4, y: picked.y + picked.height / 2 };
      const touch = await Touch.on(page);
      await touch.down(at);
      await expect.poll(() => terminal.locator(".term-selection-cells > div").count()).toBeGreaterThan(0);
      await touch.drag(at, { x: picked.x + picked.width - 4, y: at.y });
      await touch.up({ x: picked.x + picked.width - 4, y: at.y });
      await frames(page);
      await expect(gpuCanvas(terminal)).toHaveCount(1);
      expect(contrast(await ground(page, picked), plain)).toBeGreaterThanOrEqual(3);
    });
  });
});

/** The colour most pixels of `cells` have, from a screenshot, a pixel in from each edge. */
async function ground(page: Page, cells: Cells): Promise<[number, number, number]> {
  const clip = { x: Math.ceil(cells.x + 1), y: Math.ceil(cells.y + 1), width: 0, height: 0 };
  clip.width = Math.floor(cells.x + cells.width - 1) - clip.x;
  clip.height = Math.floor(cells.y + cells.height - 1) - clip.y;
  const data = (await page.screenshot({ clip })).toString("base64");
  return page.evaluate(async (png) => {
    const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob());
    const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d");
    if (context === null) throw new Error("no 2d context");
    context.drawImage(bitmap, 0, 0);
    const pixels = context.getImageData(0, 0, bitmap.width, bitmap.height).data;
    const counts = new Map<number, number>();
    for (let at = 0; at < pixels.length; at += 4) {
      const colour = ((pixels[at] ?? 0) << 16) | ((pixels[at + 1] ?? 0) << 8) | (pixels[at + 2] ?? 0);
      counts.set(colour, (counts.get(colour) ?? 0) + 1);
    }
    const most = [...counts].reduce((best, each) => (each[1] > best[1] ? each : best))[0];
    return [most >> 16, (most >> 8) & 255, most & 255] as [number, number, number];
  }, data);
}

/** Doriterm's own dark or light theme on the app and its terminals, as Settings > Appearance picks it. */
async function useTheme(page: Page, scheme: "dark" | "light"): Promise<void> {
  const [kind, name] = scheme === "dark" ? (["Dark", "Night Doriterm"] as const) : (["Light", "Day Doriterm"] as const);
  await page.goto("/settings");
  await page.getByRole("navigation", { name: "Settings" }).getByRole("button", { name: "Appearance" }).click();
  await page.getByLabel("Appearance", { exact: true }).getByRole("button", { name: kind }).click();
  await page.getByLabel("Terminal appearance").getByRole("button", { name: "Match app" }).click();
  await page
    .getByLabel("Theme list")
    .getByRole("button", { name: new RegExp(`^${kind} \\d+$`) })
    .click();
  await page
    .getByRole("radiogroup", { name: `${kind} themes` })
    .getByRole("radio", { name, exact: true })
    .click();
}

/** WCAG's relative luminance of an sRGB colour. */
function luminance(rgb: readonly number[]): number {
  const [r = 0, g = 0, b = 0] = rgb.map((value) => {
    const c = value / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG's contrast ratio of two sRGB colours. */
function contrast(a: readonly number[], b: readonly number[]): number {
  const [light, dark] = [luminance(a), luminance(b)].toSorted((x, y) => y - x);
  return ((light ?? 0) + 0.05) / ((dark ?? 0) + 0.05);
}

for (const renderer of ["webgl", "dom"] as const)
  for (const scheme of ["dark", "light"] as const)
    test.describe(`${renderer}, ${scheme}`, () => {
      test.use({ serviceWorkers: "block", deviceScaleFactor: 1 });
      test("selected cells are a block that stands out 3:1, held after the release and after output", async ({
        page,
      }) => {
        if (renderer === "webgl") {
          await drawWithWebgl(page);
          await steadyCursor(page);
        }
        await page.setViewportSize({ width: 1440, height: 900 });
        await useTheme(page, scheme);
        await page.goto("/");
        const terminal = await openNewTerminal(page);
        await terminal.click();
        // Output that lands after the release, at the top right, as an agent's footer redraws: the frame that used to
        // put the canvas back over the selection.
        await runLine(page, `clear; ${LINES}; (sleep 2; printf '\\033[s\\033[1;60Htick\\033[u') &`);
        const still = await laidOut(terminal, STILL);
        const picked = await laidOut(terminal, PICKED);
        const plain = await ground(page, still);
        const y = picked.y + picked.height / 2;
        await page.mouse.move(picked.x + 2, y);
        await page.mouse.down();
        await page.mouse.move(picked.x + picked.width, y, { steps: 6 });
        await page.mouse.up();
        await expect.poll(() => terminal.evaluate((element) => element.textContent?.includes("tick"))).toBe(true);
        await frames(page);
        const block = await ground(page, picked);
        const ratio = contrast(block, plain);
        console.log(`${renderer} ${scheme}: selection ${block.join(",")} on ${plain.join(",")}, ${ratio.toFixed(2)}:1`);
        expect(ratio).toBeGreaterThanOrEqual(3);
      });
    });
