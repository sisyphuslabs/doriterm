import type { Locator, Page } from "@playwright/test";
import { startIdleShell } from "./agents.ts";
import { coreSize, gridSize, sizesAgree } from "./core-size.ts";
import { expect, test } from "./fixtures.ts";
import { seedLayout } from "./layout-doc.ts";
import { hcOn } from "./machine-switch.ts";
import { fakeSoftKeyboard } from "./phone-key-bar.ts";
import { secondDevice } from "./second-device.ts";

// #3406: when a terminal is shared with a wider active PC viewer, a watching phone or foldable (both cover and unfolded
// inner screens, and across fold/unfold transitions without tapping input) keeps the PC's PTY columns (#2670, #2974)
// and scales the rendered grid to fit inside the terminal box so right-edge glyphs never clip mid-character.
test.use({ serviceWorkers: "block", hasTouch: true, isMobile: true, pinnedFonts: false });

const shells: string[] = [];
test.afterEach(() => {
  for (const address of shells.splice(0)) hcOn("host", ["kill", address]);
});

async function setFoldDevice(page: Page, width: number, height: number, dpr: number): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setDeviceMetricsOverride", {
    width,
    height,
    screenWidth: width,
    screenHeight: height,
    deviceScaleFactor: dpr,
    mobile: true,
  });
}

async function measureRowRightEdge(terminal: Locator, marker: string) {
  return terminal.evaluate((el, needle) => {
    const grid = el.querySelector<HTMLElement>(".term-grid");
    const rows = [...el.querySelectorAll<HTMLElement>(".term-row:not(.term-scrollback-row)")];
    const row = rows.find((each) => (each.textContent ?? "").includes(needle));
    const span = row?.querySelector("span");
    const range = document.createRange();
    if (span !== null && span !== undefined) range.selectNodeContents(span);
    const elRect = el.getBoundingClientRect();
    const gridRect = grid?.getBoundingClientRect();
    const textRect = span !== null && span !== undefined ? range.getBoundingClientRect() : null;
    return {
      elLeft: elRect.left,
      elRight: elRect.right,
      gridRight: gridRect?.right ?? Number.NaN,
      textWidth: textRect?.width ?? Number.NaN,
      textRight: textRect?.right ?? Number.NaN,
      fitScale: el.dataset["ptyFitScale"] ?? null,
      gridTransform: grid?.style.transform ?? "",
    };
  }, marker);
}

test("shared PC terminal never clips right-edge glyphs on folded or unfolded foldable screens across transitions without input (#3406)", async ({
  page,
  browser,
}) => {
  const address = startIdleShell("host", "fold-clip-3406");
  shells.push(address);
  seedLayout([{ id: "tb-fold-clip", root: [{ pane: "p1", terminal: address }] }]);

  const pc = await secondDevice(browser, { width: 1440, height: 900 });
  try {
    await pc.goto(`/?t=${encodeURIComponent(`local:${address}`)}`);
    const pcTerm = pc.locator(`[data-terminal="${address}"]`).first();
    await expect(pcTerm).toContainText("$", { timeout: 20_000 });
    await pcTerm.getByRole("textbox").focus();
    await pc.evaluate(() => document.fonts.ready);
    await expect.poll(() => sizesAgree(address, pcTerm), { timeout: 15_000 }).toBe("agree");
    await pc.keyboard.insertText("w=$(stty size | cut -d' ' -f2); printf '%*sEND\\n' $((w-3)) '' | tr ' ' 'X'");
    await pc.keyboard.press("Enter");
    await expect(pcTerm).toContainText("XXXXXEND", { timeout: 15_000 });
    const pcSize = await gridSize(pcTerm);

    await fakeSoftKeyboard(page);
    await setFoldDevice(page, 360, 840, 3);
    await page.goto(`/?t=${encodeURIComponent(`local:${address}`)}`);
    const term = page.locator(`[data-terminal="${address}"]:visible`);
    await expect(term).toContainText("XXXXXEND", { timeout: 20_000 });
    await expect.poll(() => sizesAgree(address, term), { timeout: 10_000 }).toBe("agree");
    expect(coreSize(address)).toBe(pcSize);

    // Folded cover screen (360@3): full PC-width row fits inside the box without clipping the right edge.
    await expect
      .poll(async () => {
        const m = await measureRowRightEdge(term, "XXXXXEND");
        return m.textRight <= m.elRight - 7.5 && m.textRight <= m.gridRight + 0.5;
      })
      .toBe(true);
    const folded = await measureRowRightEdge(term, "XXXXXEND");
    expect(folded.fitScale).not.toBeNull();

    // Focusing without typing or raising the keyboard must keep following the PC's PTY (D1, #2670, #2974).
    await term.getByRole("textbox").focus();
    expect(coreSize(address)).toBe(pcSize);
    expect(await gridSize(term)).toBe(pcSize);

    // Unfold to inner screen (750@2.625) without tapping input: remains unclipped and expands to use inner width.
    await setFoldDevice(page, 750, 832, 2.625);
    await expect(page.locator("aside[data-rail]")).toBeVisible({ timeout: 15_000 });
    await expect(term).toContainText("XXXXXEND", { timeout: 20_000 });
    await expect.poll(() => sizesAgree(address, term), { timeout: 10_000 }).toBe("agree");
    expect(coreSize(address)).toBe(pcSize);
    await expect
      .poll(async () => {
        const m = await measureRowRightEdge(term, "XXXXXEND");
        return m.textRight <= m.elRight - 7.5 && m.textRight <= m.gridRight + 0.5 && m.textWidth > folded.textWidth;
      })
      .toBe(true);

    // Resize within unfolded tablet tier (717@2.75) without tapping input: rescales to fit cleanly.
    await setFoldDevice(page, 717, 794, 2.75);
    await expect
      .poll(async () => {
        const m = await measureRowRightEdge(term, "XXXXXEND");
        return m.textRight <= m.elRight - 7.5 && m.textRight <= m.gridRight + 0.5;
      })
      .toBe(true);

    // Fold back to narrow cover screen (345@3.13) without tapping input: still unclipped.
    await setFoldDevice(page, 345, 805, 3.13);
    await expect(page.locator("aside[data-rail]")).toHaveCount(0, { timeout: 15_000 });
    await expect(term).toContainText("XXXXXEND", { timeout: 20_000 });
    await expect
      .poll(async () => {
        const m = await measureRowRightEdge(term, "XXXXXEND");
        return m.textRight <= m.elRight - 7.5 && m.textRight <= m.gridRight + 0.5;
      })
      .toBe(true);

    // Starting input reclaims the PTY to the phone's own grid and clears the fit scale cleanly.
    await page.getByRole("button", { name: "Show keyboard", exact: true }).click();
    await expect.poll(() => coreSize(address), { timeout: 15_000 }).not.toBe(pcSize);
    await expect.poll(() => sizesAgree(address, term), { timeout: 15_000 }).toBe("agree");
    await expect
      .poll(async () => {
        const m = await measureRowRightEdge(term, "XXXXXEND");
        return m.fitScale === null && m.gridTransform === "";
      })
      .toBe(true);
  } finally {
    await pc.context().close();
  }
});

test("watching phone updates its fit scale when the PC resizes and clears scaling once the PC closes (#3406)", async ({
  page,
  browser,
}) => {
  const address = startIdleShell("host", "fold-leave-3406");
  shells.push(address);
  seedLayout([{ id: "tb-fold-leave", root: [{ pane: "p1", terminal: address }] }]);

  const pc = await secondDevice(browser, { width: 1440, height: 900 });
  let closed = false;
  try {
    await pc.goto(`/?t=${encodeURIComponent(`local:${address}`)}`);
    const pcTerm = pc.locator(`[data-terminal="${address}"]`).first();
    await expect(pcTerm).toContainText("$", { timeout: 20_000 });
    await pcTerm.getByRole("textbox").focus();
    await expect.poll(() => sizesAgree(address, pcTerm), { timeout: 15_000 }).toBe("agree");
    const wideSize = await gridSize(pcTerm);
    await pc.keyboard.insertText("w=$(stty size | cut -d' ' -f2); printf '%*sEND\\n' $((w-3)) '' | tr ' ' 'Y'");
    await pc.keyboard.press("Enter");
    await expect(pcTerm).toContainText("YYYYYEND", { timeout: 15_000 });

    await setFoldDevice(page, 360, 840, 3);
    await page.goto(`/?t=${encodeURIComponent(`local:${address}`)}`);
    const term = page.locator(`[data-terminal="${address}"]:visible`);
    await expect(term).toContainText("YYYYYEND", { timeout: 20_000 });
    await expect.poll(() => sizesAgree(address, term), { timeout: 10_000 }).toBe("agree");
    await expect
      .poll(async () => {
        const m = await measureRowRightEdge(term, "YYYYYEND");
        return m.fitScale !== null && m.textRight <= m.elRight - 7.5;
      })
      .toBe(true);

    const wideMeasured = await measureRowRightEdge(term, "YYYYYEND");
    const wideScale = Number(wideMeasured.fitScale);
    expect(wideScale).toBeGreaterThan(0);
    expect(wideScale).toBeLessThan(1);

    // PC narrows: watching phone follows the narrower PTY size and increases its fit scale while staying unclipped.
    await pc.setViewportSize({ width: 900, height: 600 });
    await expect
      .poll(async () => (await gridSize(pcTerm)) !== wideSize && (await sizesAgree(address, pcTerm)) === "agree", {
        timeout: 15_000,
      })
      .toBe(true);
    await expect.poll(() => sizesAgree(address, term), { timeout: 10_000 }).toBe("agree");
    await expect
      .poll(async () => {
        const m = await measureRowRightEdge(term, "YYYYYEND");
        return m.fitScale !== null && Number(m.fitScale) > wideScale && m.textRight <= m.elRight - 7.5;
      })
      .toBe(true);
    const narrowedSize = coreSize(address);

    // PC closes: phone leads again, restores 1:1 scale, and sizes the PTY to its own box.
    await pc.context().close();
    closed = true;
    await expect.poll(() => coreSize(address), { timeout: 15_000 }).not.toBe(narrowedSize);
    await expect.poll(() => sizesAgree(address, term), { timeout: 15_000 }).toBe("agree");
    await expect
      .poll(async () => {
        const m = await measureRowRightEdge(term, "YYYYYEND");
        return m.fitScale === null && m.gridTransform === "" && m.textRight <= m.elRight - 7.5;
      })
      .toBe(true);
  } finally {
    if (!closed) await pc.context().close();
  }
});
