import type { Locator, Page } from "@playwright/test";
import { expect, openNewTerminal, test } from "./fixtures.ts";
import { hcOn } from "./machine-switch.ts";
import { leaveEndAsReader } from "./reader-scroll.ts";

// The service worker reloads the page once it takes control; only pwa.e2e.ts tests it.
test.use({ serviceWorkers: "block" });

const jump = (terminal: Locator) => terminal.locator("xpath=..").getByRole("button", { name: /^Jump to bottom/ });

const fromBottom = (terminal: Locator) =>
  terminal.evaluate((element) => element.scrollHeight - element.clientHeight - element.scrollTop);

/** The terminal's history and screen as the core has them: output written to the view, drawn or not (#2033). */
async function viewLines(page: Page, address: string): Promise<string[]> {
  const text = await page.evaluate(
    (at) => (Reflect.get(window, "__dorifaceTerminalText") as Record<string, () => string>)[at]?.() ?? "",
    address,
  );
  return text.split("\n").map((line) => line.trimEnd());
}

/** Holds the page's animation frames: `step()` runs those booked so far, `release()` hands the rest back to the page. */
async function holdFrames(page: Page): Promise<void> {
  await page.evaluate(() => {
    const real = {
      request: window.requestAnimationFrame.bind(window),
      cancel: window.cancelAnimationFrame.bind(window),
    };
    let held = new Map<number, FrameRequestCallback>();
    let next = 1;
    window.requestAnimationFrame = (run) => {
      held.set(next, run);
      return next++;
    };
    window.cancelAnimationFrame = (id) => void held.delete(id);
    const take = (): FrameRequestCallback[] => {
      const due = [...held.values()];
      held = new Map();
      return due;
    };
    Reflect.set(window, "__heldFrames", {
      step: () => {
        for (const run of take()) run(performance.now());
      },
      release: () => {
        window.requestAnimationFrame = real.request;
        window.cancelAnimationFrame = real.cancel;
        for (const run of take()) real.request(run);
      },
    });
  });
}

const heldFrames = (page: Page, call: "step" | "release") =>
  page.evaluate((name) => (Reflect.get(window, "__heldFrames") as Record<typeof name, () => void>)[name](), call);

test("output written right before Jump to bottom is pressed, and drawn after, is followed to the new bottom", async ({
  page,
}) => {
  await page.addInitScript(() => Reflect.set(window, "__dorifaceTerminalText", {}));
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  const address = (await terminal.getAttribute("data-terminal")) ?? "";
  await terminal.getByRole("textbox").focus();
  await page.keyboard.type("seq 1 300");
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await viewLines(page, address)).includes("300")).toBe(true);
  await leaveEndAsReader(terminal);
  await terminal.evaluate((element) => {
    element.scrollTop = 0;
  });
  await expect(jump(terminal)).toBeVisible();

  // The terminal writes output on one frame and draws it on a later one. Written while the view is up in the history,
  // the draw would leave the view where it was; Jump pressed in between has to make that draw follow to the bottom, or
  // the view stops the output's rows short of it (the echo's line and its prompt) and stays there.
  await holdFrames(page);
  hcOn("host", ["send", address, "echo fresh-output"]);
  await expect
    .poll(async () => {
      await heldFrames(page, "step");
      const lines = await viewLines(page, address);
      const echoed = lines.lastIndexOf("fresh-output");
      return echoed < 0 ? "" : (lines[echoed + 1] ?? "");
    })
    .toMatch(/^\$/);
  // Written, not drawn: its draw's frame is held. The click skips Playwright's stability wait, which needs frames.
  await jump(terminal).dispatchEvent("click");
  await heldFrames(page, "release");
  await expect.poll(() => fromBottom(terminal)).toBeLessThan(5);
  await expect(jump(terminal)).toHaveCount(0);
});
