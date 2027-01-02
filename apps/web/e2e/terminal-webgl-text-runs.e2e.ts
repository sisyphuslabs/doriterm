import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CDPSession, Locator, Page } from "@playwright/test";
import { expect, openNewTerminal, test } from "./fixtures.ts";
import { importConfig } from "./ghostty-config.ts";
import { pressShortcut } from "./platform-keys.ts";
import { drawWithWebgl } from "./preedit-ink.ts";

// While WebGL paints the live rows and the history overscan rows off the viewport, their DOM text is plain runs rather
// than a span per wide glyph (#3664). These tests measure that at the real boundary (DOM and accessibility tree during a
// Korean stream) and hold selection, copy, find, word selection, IME composition and the DOM renderer to the same
// behaviour as before the change.

test.use({
  serviceWorkers: "block",
  viewport: { width: 1524, height: 800 },
  deviceScaleFactor: 1,
  launchOptions: { args: ["--force-renderer-accessibility"] },
});

const MIXED = "ab 한글가나다 tail-CODE";

const octal = (text: string): string =>
  [...new TextEncoder().encode(text)].map((byte) => `\\${byte.toString(8)}`).join("");

async function stubClipboard(page: Page): Promise<void> {
  await page.addInitScript(() => {
    let text = "";
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        readText: async () => text,
        writeText: async (next: string) => {
          text = next;
        },
      },
    });
  });
}

const clipboard = (page: Page): Promise<string> => page.evaluate(() => navigator.clipboard.readText());

async function openGpu(page: Page): Promise<Locator> {
  await drawWithWebgl(page);
  await importConfig(page, "cursor-style-blink = false\n");
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  await terminal.getByRole("textbox").focus();
  await expect(terminal.locator("canvas.term-gpu-canvas:not([hidden])")).toHaveCount(1);
  await expect(terminal.locator(".term-grid")).toHaveClass(/\bterm-gpu-framed\b/);
  return terminal;
}

async function runLine(page: Page, line: string): Promise<void> {
  await page.keyboard.insertText(line);
  await page.keyboard.press("Enter");
}

interface RowBox {
  readonly left: number;
  readonly top: number;
  readonly height: number;
  readonly cell: number;
}

async function rowBoxOf(terminal: Locator, needle: string): Promise<RowBox | null> {
  return terminal.evaluate((root, wanted) => {
    const row = [...root.querySelectorAll<HTMLElement>(".term-grid .term-row:not(.term-scrollback-row)")].find((each) =>
      (each.textContent ?? "").includes(wanted),
    );
    if (row === undefined) return null;
    const box = row.getBoundingClientRect();
    const cell = Number.parseFloat(getComputedStyle(root).getPropertyValue("--term-cell-width"));
    return cell > 0 ? { left: box.left, top: box.top, height: box.height, cell } : null;
  }, needle);
}

async function rowBox(terminal: Locator, needle: string): Promise<RowBox> {
  await expect.poll(() => rowBoxOf(terminal, needle), { timeout: 15_000 }).not.toBeNull();
  const box = await rowBoxOf(terminal, needle);
  if (box === null) throw new Error(`no row holding ${needle}`);
  return box;
}

interface PaintedCells {
  readonly left: number;
  readonly cells: number;
}

async function paintedSelection(terminal: Locator): Promise<PaintedCells[]> {
  return terminal.evaluate((root) => {
    const cell = Number.parseFloat(getComputedStyle(root).getPropertyValue("--term-cell-width"));
    return [...root.querySelectorAll<HTMLElement>(".term-selection-cells > div")].map((div) => ({
      left: Math.round(Number.parseFloat(div.style.left) / cell),
      cells: Math.round(Number.parseFloat(div.style.width) / cell),
    }));
  });
}

async function drag(page: Page, fromX: number, toX: number, y: number): Promise<void> {
  await page.mouse.move(fromX, y);
  await page.mouse.down();
  await page.mouse.move(toX, y, { steps: 8 });
  await page.mouse.up();
}

async function printMixed(page: Page, terminal: Locator): Promise<RowBox> {
  await runLine(page, `clear; printf '${octal(MIXED)}\\n'; sleep 600`);
  return rowBox(terminal, "한글가나다");
}

async function axCounts(cdp: CDPSession): Promise<{ nodes: number; text: number }> {
  const tree = (await cdp.send("Accessibility.getFullAXTree")) as { nodes?: { role?: { value?: string } }[] };
  const nodes = tree.nodes ?? [];
  return {
    nodes: nodes.length,
    text: nodes.filter((node) => node.role?.value === "StaticText" || node.role?.value === "InlineTextBox").length,
  };
}

interface StreamSample {
  readonly wide: number;
  readonly liveWide: number;
  readonly hiddenWide: number;
  readonly visibleWide: number;
  readonly total: number;
  readonly gpu: boolean;
  readonly framed: boolean;
}

test("a Korean stream drawn with WebGL leaves wide text out of the DOM and accessibility tree, and screen readers still read it", async ({
  page,
}) => {
  test.setTimeout(180_000);
  const terminal = await openGpu(page);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Accessibility.enable");
  expect(await page.evaluate(() => document.querySelectorAll(".term-wide").length)).toBe(0);

  const lines: string[] = [];
  let syllable = 0;
  for (let line = 0; line < 320; line += 1) {
    const words: string[] = [];
    for (let word = 0; word < 12; word += 1) {
      let token = "";
      for (let part = 0; part < 3; part += 1) {
        token += String.fromCodePoint(0xac00 + (syllable % 1400));
        syllable += 1;
      }
      words.push(token);
    }
    lines.push(line % 9 === 0 ? `## ${words.slice(0, 5).join(" ")}` : `${words.join(" ")} ${line}`);
  }
  const file = join(mkdtempSync(join(tmpdir(), "stream-3664-")), "korean.txt");
  writeFileSync(file, `${lines.join("\n")}\n`);
  const cols = await terminal.evaluate((root) => {
    const grid = root.querySelector(".term-grid");
    const cell = Number.parseFloat(getComputedStyle(root).getPropertyValue("--term-cell-width"));
    return grid === null || !(cell > 0) ? 0 : Math.round(grid.getBoundingClientRect().width / cell);
  });
  expect(cols).toBeGreaterThan(40);

  await page.evaluate(() => {
    const grid = document.querySelector(".term-grid");
    if (grid === null) throw new Error("no terminal grid");
    const view = document.querySelector(".wterm") ?? grid;
    const kind: { samples: StreamSample[]; stop: () => void } = { samples: [], stop: () => {} };
    const take = (): void => {
      const box = view.getBoundingClientRect();
      let liveWide = 0;
      let hiddenWide = 0;
      let visibleWide = 0;
      for (const row of grid.querySelectorAll<HTMLElement>(":scope > .term-row")) {
        const count = row.querySelectorAll(".term-wide").length;
        if (count === 0) continue;
        if (!row.classList.contains("term-scrollback-row")) {
          liveWide += count;
          continue;
        }
        const at = row.getBoundingClientRect();
        if (at.bottom <= box.top + 0.5 || at.top >= box.bottom - 0.5) hiddenWide += count;
        else visibleWide += count;
      }
      kind.samples.push({
        wide: document.querySelectorAll(".term-wide").length,
        liveWide,
        hiddenWide,
        visibleWide,
        total: document.querySelectorAll("*").length,
        gpu: grid.classList.contains("term-gpu-active"),
        framed: grid.classList.contains("term-gpu-framed"),
      });
    };
    const timer = setInterval(take, 100);
    take();
    kind.stop = () => {
      clearInterval(timer);
      take();
    };
    Reflect.set(window, "__streamKind", kind);
  });

  await runLine(
    page,
    `clear; while IFS= read -r l; do printf '%s\\n' "$l"; sleep 0.05; done < '${file}'; printf 'DONE-STREAM\\n'`,
  );
  await expect
    .poll(
      () => page.evaluate(() => (Reflect.get(window, "__streamKind") as { samples: StreamSample[] }).samples.length),
      { timeout: 40_000 },
    )
    .toBeGreaterThan(60);

  const axDuring = await axCounts(cdp);
  const ariaDuring = await terminal.ariaSnapshot();

  await expect(terminal.locator(".term-row").filter({ hasText: "DONE-STREAM" })).not.toHaveCount(0, {
    timeout: 120_000,
  });
  const samples = await page.evaluate(() => {
    const kind = Reflect.get(window, "__streamKind") as { samples: StreamSample[]; stop: () => void };
    kind.stop();
    return kind.samples;
  });
  const settled = samples.filter((sample) => sample.gpu);
  expect(settled.length).toBeGreaterThan(50);
  expect(settled.every((sample) => sample.framed)).toBe(true);
  expect(Math.max(...settled.map((sample) => sample.liveWide))).toBe(0);
  expect(Math.max(...settled.map((sample) => sample.hiddenWide))).toBeLessThanOrEqual(Math.floor(cols / 2));
  const peakWide = Math.max(...settled.map((sample) => sample.wide));
  expect(peakWide).toBeLessThanOrEqual(2 * Math.floor(cols / 2));
  expect(Math.max(...settled.map((sample) => sample.total))).toBeLessThan(1000);
  expect(axDuring.nodes).toBeLessThan(1000);
  expect(axDuring.text).toBeLessThan(600);
  const axAfter = await axCounts(cdp);
  expect(axAfter.nodes).toBeLessThan(1000);
  const tokens = lines.flatMap((line) => line.split(" ")).filter((token) => /^[가-힣]{3}$/u.test(token));
  const flatDuring = ariaDuring.replaceAll(/\s+/gu, "");
  const flatAfter = (await terminal.ariaSnapshot()).replaceAll(/\s+/gu, "");
  expect(tokens.some((token) => flatDuring.includes(token))).toBe(true);
  expect(tokens.some((token) => flatAfter.includes(token))).toBe(true);
  console.log(`korean stream: peak wide ${peakWide} of ${cols} cols, ax ${JSON.stringify(axDuring)}`);
});

test("wheel into history gives the rows back as styled DOM text, and returning to live resumes plain runs", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const terminal = await openGpu(page);
  await runLine(page, `clear; seq 1 120; printf '${octal(MIXED)}\\n'; sleep 600`);
  const box = await rowBox(terminal, "한글가나다");
  await page.mouse.move(box.left + box.cell, box.top + box.height / 2);
  await page.mouse.wheel(0, -400);
  await expect(terminal.locator(".term-grid")).not.toHaveClass(/\bterm-gpu-active\b/);
  await expect(terminal.locator(".term-grid .term-wide").first()).toHaveCSS("clip-path", "none");
  await page.mouse.wheel(0, 10_000);
  await page.keyboard.press("Control+C");
  await expect(terminal.locator(".term-grid")).toHaveClass(/\bterm-gpu-active\b/, { timeout: 15_000 });
  await expect(terminal.locator(".term-row:not(.term-scrollback-row) .term-wide")).toHaveCount(0, { timeout: 15_000 });
});

test("dragging from the middle of a Korean run on a mixed Korean/ASCII line copies the exact characters", async ({
  page,
}) => {
  await stubClipboard(page);
  const terminal = await openGpu(page);
  const box = await printMixed(page, terminal);
  const y = box.top + box.height / 2;
  const at = (col: number): number => box.left + col * box.cell;

  await drag(page, at(7) + 0.2, at(23) - 0.2, y);
  expect(await paintedSelection(terminal)).toEqual([{ left: 7, cells: 16 }]);
  await page.keyboard.press("ControlOrMeta+c");
  await expect.poll(() => clipboard(page)).toBe("가나다 tail-CODE");

  await drag(page, at(6.3), at(23) - 0.2, y);
  expect(await paintedSelection(terminal)).toEqual([{ left: 7, cells: 16 }]);
  await page.keyboard.press("ControlOrMeta+c");
  await expect.poll(() => clipboard(page)).toBe("가나다 tail-CODE");

  await drag(page, at(5.3), at(23) - 0.2, y);
  expect(await paintedSelection(terminal)).toEqual([{ left: 5, cells: 18 }]);
  await page.keyboard.press("ControlOrMeta+c");
  await expect.poll(() => clipboard(page)).toBe("글가나다 tail-CODE");
});

test("double-clicking a Korean word or an ASCII word on a mixed line selects and copies that word", async ({
  page,
}) => {
  await stubClipboard(page);
  const terminal = await openGpu(page);
  const box = await printMixed(page, terminal);
  const y = box.top + box.height / 2;

  await page.mouse.dblclick(box.left + 16 * box.cell, y);
  expect(await paintedSelection(terminal)).toEqual([{ left: 14, cells: 9 }]);
  await page.keyboard.press("ControlOrMeta+c");
  await expect.poll(() => clipboard(page)).toBe("tail-CODE");

  await page.mouse.dblclick(box.left + 8 * box.cell, y);
  expect(await paintedSelection(terminal)).toEqual([{ left: 3, cells: 10 }]);
  await page.keyboard.press("ControlOrMeta+c");
  await expect.poll(() => clipboard(page)).toBe("한글가나다");
});

test("the find bar finds Korean text on a WebGL-drawn mixed line and marks its cells", async ({ page }) => {
  const terminal = await openGpu(page);
  const box = await printMixed(page, terminal);
  await pressShortcut(page, "terminal.search");
  const field = page.getByRole("searchbox", { name: "Find in terminal" });
  await expect(field).toBeFocused();
  await page.keyboard.type("가나다");
  const bar = page.getByRole("search");
  await expect(bar.getByRole("status")).toHaveText("1 of 1");
  const mark = page.locator('[data-find-match="current"]');
  await expect(mark).toBeVisible();
  const drawn = await mark.boundingBox();
  expect(drawn).not.toBeNull();
  expect(Math.round((drawn?.x ?? 0) - box.left)).toBe(Math.round(7 * box.cell));
  expect(Math.round((drawn?.width ?? 0) / box.cell)).toBe(6);
  await page.keyboard.press("Escape");
  await expect(bar).toHaveCount(0);
});

test("browser find finds Korean text on a WebGL-drawn mixed line and selects its cells", async ({ page }) => {
  const terminal = await openGpu(page);
  await printMixed(page, terminal);
  const textbox = terminal.getByRole("textbox");
  await textbox.blur();
  expect(
    await page.evaluate(() =>
      Reflect.apply(
        Reflect.get(window, "find") as (text: string, cs: boolean, back: boolean, wrap: boolean) => boolean,
        window,
        ["가나다", false, false, true],
      ),
    ),
  ).toBe(true);
  expect(await paintedSelection(terminal)).toEqual([{ left: 7, cells: 6 }]);
  await page.evaluate(() => document.getSelection()?.removeAllRanges());
  await textbox.focus();
});

const IME_CASES = [
  ["Korean", "한글", 4],
  ["Japanese", "日本語", 6],
  ["Chinese", "中文", 4],
  ["emoji", "😀🚀", 4],
  ["mixed-width", "a한b日c😀", 9],
] as const;

for (const [script, text, cells] of IME_CASES) {
  test(`IME composition of ${script} text draws its cells under WebGL and commits the same characters`, async ({
    page,
  }) => {
    test.skip(test.info().project.name !== "chromium", "Input.imeSetComposition is Chromium's");
    const terminal = await openGpu(page);
    await runLine(page, "cat");
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Input.imeSetComposition", { text, selectionStart: text.length, selectionEnd: text.length });
    const preedit = terminal.locator(".term-preedit");
    await expect(preedit).toHaveText(text);
    const composed = await preedit.evaluate((element) => {
      const root = element.closest(".wterm");
      const cell = Number.parseFloat(getComputedStyle(root ?? element).getPropertyValue("--term-cell-width"));
      return { cells: Math.round(element.getBoundingClientRect().width / cell) };
    });
    expect(composed.cells).toBe(cells);
    await cdp.send("Input.insertText", { text });
    await expect(preedit).toHaveCount(0);
    await expect
      .poll(() =>
        terminal.evaluate(
          (root, wanted) =>
            [...root.querySelectorAll(".term-row:not(.term-scrollback-row)")].some((row) =>
              (row.textContent ?? "").includes(wanted),
            ),
          text,
        ),
      )
      .toBe(true);
    await cdp.detach();
  });
}

test("the DOM renderer keeps one span per wide cell and the same selection and copy behaviour", async ({ page }) => {
  await stubClipboard(page);
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  await terminal.getByRole("textbox").focus();
  const box = await printMixed(page, terminal);
  const row = terminal.locator(".term-row:not(.term-scrollback-row)").filter({ hasText: "한글가나다" });
  await expect(row.locator(".term-wide")).toHaveCount(5);
  await expect(terminal.locator(".term-grid")).not.toHaveClass(/\bterm-gpu-active\b/);
  const y = box.top + box.height / 2;
  await drag(page, box.left + 7 * box.cell + 0.2, box.left + 23 * box.cell - 0.2, y);
  expect(await paintedSelection(terminal)).toEqual([{ left: 7, cells: 16 }]);
  await page.keyboard.press("ControlOrMeta+c");
  await expect.poll(() => clipboard(page)).toBe("가나다 tail-CODE");
});
