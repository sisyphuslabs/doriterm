// Verifies the terminal `Opening…` Matrix/cipher cascade canvas, WCAG AA+ contrast across dark/light terminal
// themes, reduced-motion / Animation Off static fallback (zero rAF), and clean compositor fade-out on attach.
import { devices, type Locator, type Page } from "@playwright/test";
import { endAgent, startAgent } from "./agents.ts";
import { atRest } from "./at-rest.ts";
import { expect, test } from "./fixtures.ts";
import { routeHcSocket } from "./hc-socket.ts";

const { defaultBrowserType: _engine, ...iphone } = devices["iPhone 14"];
test.use({ ...iphone, viewport: { width: 390, height: 844 }, serviceWorkers: "block" });

function relativeLuminance(cr: number, cg: number, cb: number): number {
  const ch = [cr, cg, cb].map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * (ch[0] ?? 0) + 0.7152 * (ch[1] ?? 0) + 0.0722 * (ch[2] ?? 0);
}

function contrastRatio(
  fg: readonly [number, number, number, number],
  bg: readonly [number, number, number, number],
): number {
  const [br, bgc, bb] = bg;
  const [fr, fgc, fb, fa] = fg;
  const r = fr * fa + br * (1 - fa);
  const g = fgc * fa + bgc * (1 - fa);
  const b = fb * fa + bb * (1 - fa);
  const l1 = relativeLuminance(r, g, b);
  const l2 = relativeLuminance(br, bgc, bb);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

async function pillContrast(opening: Locator): Promise<number> {
  const colors = await opening.evaluate((status) => {
    const canvas = document.createElement("canvas");
    canvas.width = 1;
    canvas.height = 1;
    const ctx = canvas.getContext("2d");
    if (ctx === null) throw new Error("no 2d context");
    const resolve = (css: string): [number, number, number, number] => {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = css;
      ctx.fillRect(0, 0, 1, 1);
      const [r = 0, g = 0, b = 0, a = 255] = ctx.getImageData(0, 0, 1, 1).data;
      return [r, g, b, a / 255];
    };
    const pill = status.querySelector("[data-slot=terminal-opening-pill]") ?? status;
    const text = pill.querySelector("span:last-child") ?? status;
    return {
      textColor: resolve(getComputedStyle(text).color),
      pillBg: resolve(getComputedStyle(pill).backgroundColor),
      canvasBg: resolve(getComputedStyle(status).backgroundColor),
    };
  });
  const vsCanvas = contrastRatio(colors.textColor, colors.canvasBg);
  const vsPill = colors.pillBg[3] === 0 ? vsCanvas : contrastRatio(colors.textColor, colors.pillBg);
  return Math.min(vsCanvas, vsPill);
}

async function openHeldAgent(page: Page, name: string) {
  const socket = await routeHcSocket(page);
  const address = startAgent("host", name, "working", "website");
  await page.goto("/");
  const row = page.getByRole("button", { name: new RegExp(`\\b${name}\\b`) }).first();
  await expect(row).toBeVisible({ timeout: 20_000 });
  await atRest(page);
  const release = socket.hold("terminal.attach");
  await row.click();
  const opening = page.getByRole("status", { name: "Opening terminal" });
  await expect(opening).toBeAttached({ timeout: 20_000 });
  await expect(opening.getByText("Opening…")).toBeVisible({ timeout: 5_000 });
  return { address, opening, release };
}

for (const combo of [
  { id: "nord-dark", mode: "dark", light: "nord-light", dark: "nord", terminal: "match", scheme: "dark" },
  { id: "nord-light", mode: "light", light: "nord-light", dark: "nord", terminal: "match", scheme: "light" },
  { id: "night-darkterm", mode: "dark", light: "day", dark: "night", terminal: "match", scheme: "dark" },
  { id: "day-lightterm", mode: "light", light: "day", dark: "night", terminal: "match", scheme: "light" },
] as const) {
  test(`matrix cascade canvas animates on opening, preserves WCAG AA+ contrast, and fades out cleanly (${combo.id})`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: combo.mode });
    await page.addInitScript(
      (appearance) => {
        localStorage.setItem("doriface.appearance", JSON.stringify(appearance));
      },
      {
        mode: combo.mode,
        light: combo.light,
        dark: combo.dark,
        terminal: combo.terminal,
        motion: "natural",
        custom: [],
      },
    );

    const { address, opening, release } = await openHeldAgent(page, `matrix-${combo.id}`);
    try {
      await atRest(page);
      await expect(opening.locator('[data-slot="terminal-opening-pill"]')).toBeVisible();
      await expect(opening.locator('[data-slot="spinner"]')).toHaveCount(0);
      const canvas = opening.locator('[data-slot="terminal-opening-matrix"]');
      await expect(canvas).toBeVisible();
      await expect(canvas).toHaveAttribute("data-motion-state", "running");
      await expect(canvas).toHaveAttribute("data-matrix-scheme", combo.scheme);

      const first = await canvas.evaluate((el: HTMLCanvasElement) => {
        const ctx = el.getContext("2d");
        const data = ctx?.getImageData(0, 0, el.width, el.height).data ?? new Uint8ClampedArray();
        let nonZeroAlpha = 0;
        for (let i = 3; i < data.length; i += 4) if ((data[i] ?? 0) > 4) nonZeroAlpha += 1;
        return { width: el.width, height: el.height, nonZeroAlpha, url: el.toDataURL() };
      });
      expect(first.width).toBeGreaterThan(300);
      expect(first.height).toBeGreaterThan(300);
      expect(first.nonZeroAlpha).toBeGreaterThan(100);

      // Verify the cascade actually advances frames rather than painting a static image.
      await page.waitForTimeout(180);
      const secondUrl = await canvas.evaluate((el: HTMLCanvasElement) => el.toDataURL());
      expect(secondUrl).not.toBe(first.url);

      // WCAG AA+ pill contrast holds over the cascading matrix.
      expect(await pillContrast(opening)).toBeGreaterThanOrEqual(4.5);

      // Release attach: role="status" clears and exit fade-out completes with zero leftover canvas or exit layer.
      release();
      await expect(opening).toHaveCount(0, { timeout: 10_000 });
      await atRest(page);
      await expect(page.locator('[data-slot="terminal-opening-matrix"]')).toHaveCount(0);
      await expect(page.locator('[data-slot="terminal-opening-exit"]')).toHaveCount(0);
    } finally {
      endAgent("host", address);
    }
  });
}

function sampleMeanRgb(canvas: Locator) {
  return canvas.evaluate((el: HTMLCanvasElement) => {
    const ctx = el.getContext("2d");
    const data = ctx?.getImageData(0, 0, el.width, el.height).data ?? new Uint8ClampedArray();
    let r = 0;
    let g = 0;
    let b = 0;
    let count = 0;
    for (let i = 0; i < data.length; i += 4) {
      if ((data[i + 3] ?? 0) > 20) {
        r += data[i] ?? 0;
        g += data[i + 1] ?? 0;
        b += data[i + 2] ?? 0;
        count += 1;
      }
    }
    return count === 0 ? [0, 0, 0] : [r / count, g / count, b / count];
  });
}

test("adapts canvas glyph colors and pill contrast live when switching Nord -> Light -> Dark while Opening is visible", async ({
  page,
}) => {
  // Default system mode uses Nord (dark) and Nord Light (light).
  await page.emulateMedia({ colorScheme: "dark" });
  await page.addInitScript(() => {
    localStorage.setItem(
      "doriface.appearance",
      JSON.stringify({
        mode: "system",
        light: "nord-light",
        dark: "nord",
        terminal: "match",
        motion: "natural",
        custom: [],
      }),
    );
  });

  const { address, opening, release } = await openHeldAgent(page, "live-theme");
  try {
    await atRest(page);
    const canvas = opening.locator('[data-slot="terminal-opening-matrix"]');
    await expect(canvas).toHaveAttribute("data-matrix-scheme", "dark");
    const nordInk = await sampleMeanRgb(canvas);
    // Nord dark foreground is bright cool snow (#d8dee9 -> high luminance).
    expect(relativeLuminance(nordInk[0] ?? 0, nordInk[1] ?? 0, nordInk[2] ?? 0)).toBeGreaterThan(0.5);
    expect(await pillContrast(opening)).toBeGreaterThanOrEqual(4.5);

    // Live system switch to Light (Nord Light): dark Polar Night ink (#414858 -> low luminance).
    await page.emulateMedia({ colorScheme: "light" });
    await expect(canvas).toHaveAttribute("data-matrix-scheme", "light");
    const lightInk = await sampleMeanRgb(canvas);
    expect(relativeLuminance(lightInk[0] ?? 0, lightInk[1] ?? 0, lightInk[2] ?? 0)).toBeLessThan(0.2);
    expect(await pillContrast(opening)).toBeGreaterThanOrEqual(4.5);

    // Live switch back to Dark (Nord): bright ink returns cleanly with zero stale colors.
    await page.emulateMedia({ colorScheme: "dark" });
    await expect(canvas).toHaveAttribute("data-matrix-scheme", "dark");
    const darkAgainInk = await sampleMeanRgb(canvas);
    expect(relativeLuminance(darkAgainInk[0] ?? 0, darkAgainInk[1] ?? 0, darkAgainInk[2] ?? 0)).toBeGreaterThan(0.5);
    expect(await pillContrast(opening)).toBeGreaterThanOrEqual(4.5);

    release();
    await expect(opening).toHaveCount(0, { timeout: 10_000 });
    await atRest(page);
  } finally {
    endAgent("host", address);
  }
});

for (const mode of [
  { id: "prefers-reduced-motion", emulateReduce: true, motion: "natural" },
  { id: "animation-off", emulateReduce: false, motion: "off" },
] as const) {
  test(`skips matrix canvas and runs zero rAF callbacks under ${mode.id}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: "dark", reducedMotion: mode.emulateReduce ? "reduce" : "no-preference" });
    await page.addInitScript((motion) => {
      localStorage.setItem(
        "doriface.appearance",
        JSON.stringify({ mode: "dark", light: "day", dark: "night", terminal: "match", motion, custom: [] }),
      );
      const counter = { frames: 0 };
      Reflect.set(window, "__openingRafCount", counter);
      const nativeRaf = window.requestAnimationFrame.bind(window);
      window.requestAnimationFrame = (cb) =>
        nativeRaf((ts) => {
          counter.frames += 1;
          cb(ts);
        });
    }, mode.motion);

    const { address, opening, release } = await openHeldAgent(page, `static-${mode.id}`);
    try {
      await atRest(page);
      await expect(opening.locator('[data-slot="terminal-opening-pill"]')).toBeVisible();
      await expect(opening.locator('[data-slot="spinner"]')).toHaveCount(0);
      await expect(opening.locator('[data-slot="terminal-opening-matrix"]')).toHaveCount(0);

      const before = await page.evaluate(() => (Reflect.get(window, "__openingRafCount") as { frames: number }).frames);
      await page.waitForTimeout(350);
      const after = await page.evaluate(() => (Reflect.get(window, "__openingRafCount") as { frames: number }).frames);
      expect(after - before).toBe(0);

      release();
      await expect(opening).toHaveCount(0, { timeout: 10_000 });
      await atRest(page);
    } finally {
      endAgent("host", address);
    }
  });
}
