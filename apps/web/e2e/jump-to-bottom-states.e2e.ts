import type { Locator } from "@playwright/test";
import { expect, followSystemAppearance, openNewTerminal, test } from "./fixtures.ts";
import { hcOn } from "./machine-switch.ts";
import { endOwnTerminals } from "./own-terminals.ts";
import { scrollUpAsReader } from "./reader-scroll.ts";

// Jump to bottom floats over the terminal's text, so every state keeps an opaque fill the arrow reads against (#3711).
endOwnTerminals();
test.use({ serviceWorkers: "block" });

type Rgba = readonly [number, number, number, number];

const parse = (color: string): Rgba => {
  const parts = color.match(/[\d.]+/g)?.map(Number) ?? [];
  return [parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0, parts[3] ?? 1];
};

const channel = (value: number) => {
  const c = value / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};

const luminance = ([r, g, b]: Rgba): number => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);

const contrast = (a: Rgba, b: Rgba): number => {
  const [la, lb] = [luminance(a), luminance(b)];
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
};

const paint = (button: Locator) =>
  button.evaluate((element) => {
    const style = getComputedStyle(element);
    return { fill: style.backgroundColor, tint: style.backgroundImage, arrow: style.color };
  });

for (const colorScheme of ["light", "dark"] as const) {
  test(`${colorScheme}: Jump to bottom stays opaque and readable at rest, hovered and pressed`, async ({ page }) => {
    await followSystemAppearance(page);
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    await page.goto("/");
    const terminal = await openNewTerminal(page);
    const address = await terminal.getAttribute("data-terminal");
    if (address === null) throw new Error("terminal has no address");
    hcOn("host", ["send", address, "for i in $(seq 1 300); do printf 'history-%03d\\n' $i; done"]);
    await expect(terminal).toContainText("history-300", { timeout: 15_000 });
    await scrollUpAsReader(terminal, 50);
    const button = page.getByRole("button", { name: /^Jump to bottom/ });
    await expect(button).toBeVisible();

    const rest = await paint(button);
    await button.hover();
    await expect.poll(async () => (await paint(button)).fill).not.toBe(rest.fill);
    const hover = await paint(button);
    expect(parse(hover.fill)[3]).toBe(1);
    expect(contrast(parse(hover.arrow), parse(hover.fill))).toBeGreaterThanOrEqual(4.5);

    await page.mouse.down();
    try {
      const pressed = await paint(button);
      expect(parse(pressed.fill)[3]).toBe(1);
      expect(pressed.tint).not.toBe("none");
    } finally {
      await page.mouse.up();
    }
  });
}
