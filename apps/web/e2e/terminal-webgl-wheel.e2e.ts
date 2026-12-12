import { expect, openNewTerminal, test } from "./fixtures.ts";
import { drawWithWebgl } from "./preedit-ink.ts";

test.use({ serviceWorkers: "block" });

test("a wheel reported to an alternate-screen program does not replace the live GPU frame", async ({ page }) => {
  await drawWithWebgl(page);
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  await terminal.getByRole("textbox").focus();
  await page.keyboard.type(
    "stty -icanon -echo min 1 time 0; printf '\\033[?1049h\\033[?1000h\\033[?1006hALT-%s\\n' READY; cat -v\r",
  );
  await expect(terminal).toContainText("ALT-READY");
  const canvas = terminal.locator(".term-gpu-canvas");
  await expect(canvas).toBeVisible();
  await terminal
    .locator(".term-row:not(.term-scrollback-row)")
    .first()
    .hover({ position: { x: 12, y: 6 } });

  // Record loss of the visible frame at wheel dispatch, before the program's echo can redraw it.
  await terminal.evaluate((element) => {
    element.addEventListener(
      "wheel",
      () => {
        const frame = element.querySelector<HTMLCanvasElement>(".term-gpu-canvas");
        element.setAttribute("data-wheel-frame", frame?.hidden === false ? "visible" : "hidden");
      },
      { once: true },
    );
  });
  await page.mouse.wheel(0, -120);
  await expect(terminal).toContainText(/\^\[\[<64;\d+;\d+M/);
  await expect(terminal).toHaveAttribute("data-wheel-frame", "visible");
});

test("a wheel into shell history reveals the correct DOM rows from a live GPU frame", async ({ page }) => {
  await drawWithWebgl(page);
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  await terminal.getByRole("textbox").focus();
  await page.keyboard.type("seq 1 500\r");
  await expect(terminal).toContainText(/\b500\b/);
  await expect(terminal.locator(".term-gpu-canvas")).toBeVisible();
  await terminal.hover();

  await page.mouse.wheel(0, -600);
  await expect(terminal.locator(".term-gpu-canvas")).toBeHidden();
  await expect
    .poll(() =>
      terminal.evaluate((element) => {
        const { top, bottom } = element.getBoundingClientRect();
        return Array.from(element.querySelectorAll(".term-scrollback-row"), (row) => {
          const rect = row.getBoundingClientRect();
          return rect.top >= top && rect.bottom <= bottom && /^\d+$/.test(row.textContent?.trim() ?? "");
        }).includes(true);
      }),
    )
    .toBe(true);
});
