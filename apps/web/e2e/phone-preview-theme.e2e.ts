import { BUILTIN_PALETTES, contrast, parseRgb, resolveTheme, themeVariables } from "@doriface/ui/theme";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { endAgent, startIdleShell } from "./agents.ts";
import { expect, test } from "./fixtures.ts";
import { seedSpaces } from "./layout-doc.ts";

test.use({ serviceWorkers: "block", viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

const palettes = Object.entries(BUILTIN_PALETTES).map(([id, palette]) => ({
  id,
  theme: resolveTheme(palette),
}));

function rgb(value: string): number {
  const hex = parseRgb(value);
  if (hex !== undefined) return hex;
  const channels = /^rgb\((\d+), (\d+), (\d+)\)$/.exec(value);
  if (channels === null) throw new Error(`Expected an opaque color, got ${value}`);
  return (Number(channels[1]) << 16) | (Number(channels[2]) << 8) | Number(channels[3]);
}

for (const mode of ["light", "dark"] as const) {
  for (const terminal of ["dark", "app"] as const) {
    test(`${mode} app with ${terminal} terminals keeps preview title and output readable across palettes`, async ({
      page,
    }, testInfo) => {
      const folder = mkdtempSync(join(tmpdir(), "preview-theme-"));
      const address = startIdleShell("host", "preview-shell", "preview");
      seedSpaces([
        {
          id: "spc-preview",
          name: "preview",
          folder,
          tabs: [{ id: "tb-preview", name: "Terminal preview", terminal: address }],
        },
      ]);
      try {
        const light = terminal === "app" && mode === "light";
        // Nord first gives the reported default a before/after capture in each appearance.
        const choices = palettes.filter((entry) => entry.theme.light === light);
        choices.sort((a, b) => Number(b.id.startsWith("nord")) - Number(a.id.startsWith("nord")));
        await page.goto("/?v=spaces&s=space%3Aspc-preview");
        // Each palette replaces this page's appearance, so these checks share one ordered browser session.
        await choices.reduce(async (previous, choice) => {
          await previous;
          await page.evaluate((appearance) => localStorage.setItem("doriface.appearance", JSON.stringify(appearance)), {
            mode,
            terminal,
            dark: light ? "nord" : choice.id,
            light: light ? choice.id : "nord-light",
          });
          await page.reload();
          const cell = page.locator("[data-pane-cell]").filter({ hasText: "preview-shell" });
          await expect(cell).toBeVisible();
          await expect(cell).toContainText("$");
          if (choice.id === "nord" || choice.id === "nord-light") {
            await page.screenshot({ path: testInfo.outputPath(`${mode}-${terminal}.png`) });
          }
          const paint = await cell.evaluate((element) => {
            const title = element.firstElementChild?.lastElementChild;
            const output = element.lastElementChild;
            if (title === undefined || title === null || output === null)
              throw new Error("preview title or output missing");
            const view = element.ownerDocument.defaultView;
            if (view === null) throw new Error("preview window missing");
            const background = (node: Element): string => {
              let current = node;
              while (
                current.parentElement !== null &&
                view.getComputedStyle(current).backgroundColor === "rgba(0, 0, 0, 0)"
              ) {
                current = current.parentElement;
              }
              return view.getComputedStyle(current).backgroundColor;
            };
            return {
              title: getComputedStyle(title).color,
              titleBackground: background(title),
              output: getComputedStyle(output).color,
              outputBackground: background(output),
            };
          });
          const vars = themeVariables(choice.theme);
          expect(
            contrast(rgb(paint.output), rgb(paint.outputBackground)),
            `${choice.id} output contrast`,
          ).toBeGreaterThanOrEqual(4.5);
          expect(
            contrast(rgb(paint.title), rgb(paint.titleBackground)),
            `${choice.id} title contrast`,
          ).toBeGreaterThanOrEqual(4.5);
          expect(rgb(paint.output), `${choice.id} terminal foreground`).toBe(rgb(vars["term-fg"] ?? ""));
          expect(rgb(paint.outputBackground), `${choice.id} terminal background`).toBe(rgb(vars["term-bg"] ?? ""));
        }, Promise.resolve());
      } finally {
        endAgent("host", address);
        rmSync(folder, { recursive: true, force: true });
      }
    });
  }
}
