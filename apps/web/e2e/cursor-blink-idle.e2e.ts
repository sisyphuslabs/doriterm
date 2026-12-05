import type { Locator, Page } from "@playwright/test";
import { BLINK_ANIMATION, BLINK_PHASE_MS } from "../src/terminal/cursor-overlay.ts";
import { atRest } from "./at-rest.ts";
import { pickFile } from "./file-input.ts";
import { expect, openNewTerminal, test } from "./fixtures.ts";
import { drawWithWebgl } from "./preedit-ink.ts";

test.use({ serviceWorkers: "block" });

// An idle terminal must cost its renderer nothing per frame (#3459 S4): the focused cursor blinks as one layer of its
// own (.term-cursor-blink) faded in and out by an opacity Web Animation the compositor runs, while the grid draws the cell
// under it as it is. It must look exactly as wterm's keyframes drew it, per shape: a block (cursor-blink) in the cursor
// colour with the app background as its text, then the cell; a bar or underline (cursor-line-blink) its line, then
// none, its text untouched; a configured block_hollow (doriface-hollow-blink, render-css.ts) its outline, then a
// transparent one.

/** How an element is drawn, as the browser computed it. */
interface Drawing {
  readonly background: string;
  readonly color: string;
  readonly boxShadow: string;
  readonly outlineStyle: string;
  readonly outlineColor: string;
}

interface Blink {
  /** The blinking layer: the on phase. */
  readonly on: Drawing;
  /** The grid's cursor cell under it: the off phase. */
  readonly off: Drawing;
  /** The cell under the cursor drawn as wterm's 50% keyframe drew it: its own background and colour. */
  readonly cell: Drawing;
  /** The block's 0% keyframe: the cursor colour, with the app background as the text's colour. */
  readonly block: Drawing;
  /** Every running animation on the page: its name and the properties its keyframes animate. */
  readonly animations: readonly { readonly name: string; readonly properties: readonly string[] }[];
}

const TRANSPARENT = "rgba(0, 0, 0, 0)";
/** A bar or underline's off phase: cursor-line-blink's none, as Chromium computed it, matched to the line's inset. */
const NO_LINE = "rgba(0, 0, 0, 0) 0px 0px 0px 0px inset";

/** The terminal's blink as drawn once the page is at rest (no other motion running); fails if no layer is drawn. */
async function readBlink(terminal: Locator): Promise<Blink> {
  await atRest(terminal.page());
  return terminal.evaluate((element) => {
    // oxlint-disable-next-line unicorn/consistent-function-scoping -- the page sees only this function's own body
    const draw = (node: Element): Drawing => {
      const style = getComputedStyle(node);
      return {
        background: style.backgroundColor,
        color: style.color,
        boxShadow: style.boxShadow,
        outlineStyle: style.outlineStyle,
        outlineColor: style.outlineColor,
      };
    };
    const layer = element.querySelector(".term-cursor-blink");
    const span = element.querySelector(".term-cursor");
    if (layer === null || span === null) throw new Error("the terminal draws no blinking cursor");
    // A copy of the cursor's cell, not a cursor, drawn in the given colours as the page resolves them there.
    const probe = (background: string, color: string): Drawing => {
      const copy = span.cloneNode(true);
      if (!(copy instanceof HTMLElement)) throw new Error("the cursor is not an element");
      copy.classList.remove("term-cursor");
      copy.style.background = background;
      copy.style.color = color;
      span.after(copy);
      const drawn = draw(copy);
      copy.remove();
      return drawn;
    };
    const running = document.getAnimations().filter((animation) => animation.playState === "running");
    return {
      on: draw(layer),
      off: draw(span),
      cell: probe("var(--term-cell-bg, transparent)", "var(--term-cell-fg, inherit)"),
      block: probe("var(--term-app-cursor, var(--term-cursor))", "var(--term-app-bg, var(--term-bg))"),
      animations: running.map((animation) => ({
        name: animation instanceof CSSAnimation ? animation.animationName : animation.id,
        properties:
          animation.effect instanceof KeyframeEffect
            ? [
                ...new Set(
                  animation.effect
                    .getKeyframes()
                    .flatMap((frame) =>
                      Object.keys(frame).filter(
                        (key) => !["offset", "easing", "composite", "computedOffset"].includes(key),
                      ),
                    ),
                ),
              ]
            : [],
      })),
    };
  });
}

/**
 * The off phase is the grid's cell as it is, in every shape (no block, no bar or underline, no outline), and the only
 * running animation is the layer's, which animates opacity alone: what the compositor runs without the main thread.
 * A bar's or an underline's text keeps its own colour (cursor-text too) in both phases, so only a block's is the cell's.
 */
function expectCompositorBlink(blink: Blink, text: "cell" | "kept" = "cell"): void {
  expect(blink.animations).toEqual([{ name: BLINK_ANIMATION, properties: ["opacity"] }]);
  expect(blink.off.background).toBe(blink.cell.background);
  if (text === "cell") expect(blink.off.color).toBe(blink.cell.color);
  expect(["none", NO_LINE]).toContain(blink.off.boxShadow);
  expect(blink.off.outlineStyle === "none" || blink.off.outlineColor === TRANSPARENT).toBe(true);
}

/** The blinking layer's place in its current blink, in ms from its on phase's start (a whole blink is two phases). */
const phaseMs = (terminal: Locator): Promise<number> =>
  terminal.evaluate((element, blink) => {
    const animation = element.querySelector(".term-cursor-blink")?.getAnimations()[0];
    return Number(animation?.currentTime ?? Number.NaN) % blink;
  }, 2 * BLINK_PHASE_MS);

/** The cursor as drawn while it does not blink: the steady `shape` (DECSCUSR 2, 4 or 6), in the config's colours. */
async function steadyCursor(terminal: Locator, shape: "2" | "4" | "6"): Promise<Drawing> {
  await run(terminal, `printf '\\033[${shape} q'`);
  await expect(terminal.locator(".term-grid")).toHaveAttribute("data-cursor-blink", "false");
  await expect(terminal.locator(".term-cursor-blink")).toHaveCount(0);
  await expect(terminal).not.toHaveAttribute("data-cursor-blinking");
  return terminal.locator(".term-cursor").evaluate((span) => {
    const style = getComputedStyle(span);
    return {
      background: style.backgroundColor,
      color: style.color,
      boxShadow: style.boxShadow,
      outlineStyle: style.outlineStyle,
      outlineColor: style.outlineColor,
    };
  });
}

/** Opens a terminal in the workspace on screen and focuses it; its cursor blinks. */
async function focusedTerminal(page: Page): Promise<Locator> {
  const terminal = await openNewTerminal(page);
  await terminal.getByRole("textbox").focus();
  await expect(terminal).toHaveClass(/\bfocused\b/);
  await expect(terminal.locator(".term-cursor-blink")).toHaveCount(1);
  return terminal;
}

/** Runs a command in the terminal's shell, as typed. */
async function run(terminal: Locator, command: string): Promise<void> {
  await terminal.getByRole("textbox").pressSequentially(command);
  await terminal.getByRole("textbox").press("Enter");
}

/** Imports a Ghostty config through Settings, as a person does, and closes Settings back to the workspace. */
async function importConfig(page: Page, text: string): Promise<void> {
  await page.goto("/settings");
  await page.getByRole("navigation", { name: "Settings" }).getByRole("button", { name: "Terminal" }).click();
  await pickFile(page, "Import Ghostty config…", "config", text);
  const preview = page.getByRole("dialog", { name: "Import this Ghostty config?" });
  await preview.getByRole("button", { name: "Import", exact: true }).click();
  await expect(preview).toHaveCount(0);
  await page.getByRole("button", { name: "Close settings" }).first().click();
}

/**
 * Arms a watch on the blinking layer: once `changed` sees what the test waits for, it records the layer's place in its
 * blink at that moment (before any frame passes) on the element as `key`, for {@link readMark}.
 */
type Watch = "kind" | "moved" | "back";
function markWhen(terminal: Locator, watch: Watch, key: string): Promise<void> {
  return terminal.evaluate(
    (element, { watch: what, key: name }) => {
      const layer = (): Element | null => element.querySelector(".term-cursor-blink");
      const start = layer()?.getAttribute("style") ?? null;
      let gone = false;
      const at = (): number => Number(layer()?.getAnimations()[0]?.currentTime ?? Number.NaN);
      const result = new Promise<number>((settle) => {
        const observer = new MutationObserver(() => {
          const now = layer();
          if (what === "back" && now === null) gone = true;
          const seen =
            (what === "kind" && now?.getAttribute("data-kind") === "line") ||
            (what === "moved" && now !== null && now.getAttribute("style") !== start) ||
            (what === "back" && now !== null && gone);
          if (!seen) return;
          observer.disconnect();
          settle(at());
        });
        observer.observe(element, { attributes: true, childList: true, subtree: true });
      });
      Reflect.set(element, name, result);
    },
    { watch, key },
  );
}

const readMark = (terminal: Locator, key: string): Promise<number> =>
  terminal.evaluate((element, name) => Reflect.get(element, name) as Promise<number>, key);

test("an idle focused block cursor blinks on the compositor, off to the cell as it is", async ({ page }) => {
  await page.goto("/");
  const terminal = await focusedTerminal(page);
  const blink = await readBlink(terminal);
  expectCompositorBlink(blink);
  expect(blink.on.background).toBe(blink.block.background);
  expect(blink.on.background).not.toBe(blink.cell.background);
});

test("a bar and an underline asked for by the program blink their line off", async ({ page }) => {
  await page.goto("/");
  const terminal = await focusedTerminal(page);
  const grid = terminal.locator(".term-grid");
  await run(terminal, String.raw`printf '\033[5 q'`);
  await expect(grid).toHaveAttribute("data-cursor-shape", "bar");
  const bar = await readBlink(terminal);
  expectCompositorBlink(bar);
  expect(bar.on.boxShadow).not.toBe("none");

  await run(terminal, String.raw`printf '\033[3 q'`);
  await expect(grid).toHaveAttribute("data-cursor-shape", "underline");
  await expect(terminal.locator(".term-cursor-blink")).toHaveAttribute("data-shape", "underline");
  const underline = await readBlink(terminal);
  expectCompositorBlink(underline);
  expect(underline.on.boxShadow).not.toBe("none");
  expect(underline.on.boxShadow).not.toBe(bar.on.boxShadow);
});

test("a configured block_hollow cursor blinks its outline off", async ({ page }) => {
  await importConfig(page, "cursor-style = block_hollow\n");
  const terminal = await focusedTerminal(page);
  await expect(terminal).toHaveClass(/\bcursor-hollow\b/);
  const blink = await readBlink(terminal);
  expectCompositorBlink(blink);
  expect(blink.on.outlineStyle).toBe("solid");
  expect(blink.on.outlineColor).not.toBe(TRANSPARENT);
});

// The block's keyframes set the text's colour in both phases, over the config's cursor-text: a blinking block never
// showed it, a steady one does.
test("a blinking block draws the app background over the cursor colour, never cursor-text, then the cell", async ({
  page,
}) => {
  await importConfig(page, "cursor-text = #ff00ff\n");
  const terminal = await focusedTerminal(page);
  const blink = await readBlink(terminal);
  expectCompositorBlink(blink);
  expect(blink.on.background).toBe(blink.block.background);
  expect(blink.on.color).toBe(blink.block.color);
  const steady = await steadyCursor(terminal, "2");
  expect(steady.color, "the config's cursor-text reaches a steady block").toBe("rgb(255, 0, 255)");
  expect(blink.on.color).not.toBe(steady.color);
});

// The line's keyframes set only the box-shadow: the text keeps the config's cursor-text in both phases.
test("a blinking bar and underline keep the configured cursor-text colour in both phases", async ({ page }) => {
  await importConfig(page, "cursor-text = #ff00ff\n");
  const terminal = await focusedTerminal(page);
  for (const [blinking, steadyShape, shape] of [
    ["5", "6", "bar"],
    ["3", "4", "underline"],
  ] as const) {
    // oxlint-disable-next-line no-await-in-loop -- one shape after the other, in one shell
    const still = await steadyCursor(terminal, steadyShape);
    expect(still.color, `the config's cursor-text reaches a steady ${shape}`).toBe("rgb(255, 0, 255)");
    // oxlint-disable-next-line no-await-in-loop -- as above
    await run(terminal, `printf '\\033[${blinking} q'`);
    // oxlint-disable-next-line no-await-in-loop -- as above
    await expect(terminal.locator(".term-cursor-blink")).toHaveAttribute("data-shape", shape);
    // oxlint-disable-next-line no-await-in-loop -- as above
    const blink = await readBlink(terminal);
    expectCompositorBlink(blink, "kept");
    expect(blink.off.color, shape).toBe(still.color);
    expect(blink.on.boxShadow, shape).toBe(still.boxShadow);
    expect(blink.off.boxShadow, shape).toBe(NO_LINE);
  }
});

// A DECSCUSR from a block to a bar renamed wterm's animation (cursor-blink to cursor-line-blink), which started it over:
// vim entering insert mode showed its bar at once, never hidden for what was left of the block's off phase.
test("a block switched to a bar while it is off shows the bar on at once", async ({ page }) => {
  await page.goto("/");
  const terminal = await focusedTerminal(page);
  // With echo off the shell's read takes Enter without moving the cursor: what starts the blink over is the new shape.
  await run(terminal, String.raw`stty -echo; echo waiting-$((6*7)); read line; printf '\033[5 q'; sleep 30`);
  await expect(terminal).toContainText("waiting-42", { timeout: 15_000 });
  await expect.poll(() => phaseMs(terminal)).toBeGreaterThan(BLINK_PHASE_MS);
  await markWhen(terminal, "kind", "atSwitch");
  await terminal.getByRole("textbox").press("Enter");
  expect(await readMark(terminal, "atSwitch"), "the bar starts its blink on").toBeLessThan(BLINK_PHASE_MS / 2);
});

// A cursor that has just moved shows on at once, never hidden for what was left of an off phase, as wterm's animation
// started over with the cursor's rebuilt span.
test("typing while the cursor is off draws it on as soon as it moves", async ({ page }) => {
  await page.goto("/");
  const terminal = await focusedTerminal(page);
  await expect.poll(() => phaseMs(terminal)).toBeGreaterThan(BLINK_PHASE_MS);
  await markWhen(terminal, "moved", "atMove");
  await terminal.getByRole("textbox").press("x");
  expect(await readMark(terminal, "atMove"), "the moved cursor starts its blink on").toBeLessThan(BLINK_PHASE_MS / 2);
});

// The hide rule (styles.css) stopped wterm's animation while a composition hid the cursor, and its removal started a
// fresh one: a composition cancelled with nothing typed shows the cursor on at once, never off for what was left of a
// phase, and nothing blinks meanwhile.
test("a composition cancelled while the cursor is off shows it on at once, for a whole on phase", async ({ page }) => {
  await page.goto("/");
  const terminal = await focusedTerminal(page);
  const cdp = await page.context().newCDPSession(page);
  await expect.poll(() => phaseMs(terminal)).toBeGreaterThan(BLINK_PHASE_MS);
  await markWhen(terminal, "back", "afterComposition");
  await cdp.send("Input.imeSetComposition", { text: "\u{AC01}", selectionStart: 1, selectionEnd: 1 });
  await expect(terminal).toHaveAttribute("data-preedit", "");
  await expect(terminal.locator(".term-cursor-blink")).toHaveCount(0);
  await cdp.send("Input.imeSetComposition", { text: "", selectionStart: 0, selectionEnd: 0 });
  await expect(terminal).not.toHaveAttribute("data-preedit");
  expect(await readMark(terminal, "afterComposition"), "shown again from its on phase").toBeLessThan(
    BLINK_PHASE_MS / 2,
  );
});

test("an unfocused pane and a steady cursor do not blink", async ({ page }) => {
  await page.goto("/");
  const first = await focusedTerminal(page);
  await page.getByRole("button", { name: "Split right" }).first().click();
  const second = page.locator('[data-focused="true"] [data-terminal]');
  await expect(second).not.toHaveAttribute("data-terminal", (await first.getAttribute("data-terminal")) ?? "");
  await expect(second).toContainText("$", { timeout: 15_000 });
  await second.getByRole("textbox").focus();
  await expect(second).toHaveClass(/\bfocused\b/);
  expectCompositorBlink(await readBlink(second));
  await expect(first.locator(".term-cursor-blink")).toHaveCount(0);
  await expect(first).not.toHaveAttribute("data-cursor-blinking");

  // A steady cursor asked for by the program draws no blinking layer.
  await run(second, String.raw`printf '\033[2 q'`);
  await expect(second.locator(".term-grid")).toHaveAttribute("data-cursor-blink", "false");
  await expect(second.locator(".term-cursor-blink")).toHaveCount(0);
  await expect(second).not.toHaveAttribute("data-cursor-blinking");
});

/** The blinking layer's place in its whole run, in ms (it only grows unless the blink starts over). */
const runMs = (terminal: Locator): Promise<number> =>
  terminal.evaluate((element) =>
    Number(element.querySelector(".term-cursor-blink")?.getAnimations()[0]?.currentTime ?? Number.NaN),
  );

// A DECSCUSR changes only the grid's data-cursor-shape and data-cursor-blink: wterm rebuilds no row for it, and its WebGL
// frame wrote neither until the text synced (150 ms to 1 s later). With nothing printed (echo off, so the shell's read
// takes Enter without moving the cursor), the blinking layer still takes each new shape at once; a bar becoming an
// underline keeps its blink's phase, as wterm's one line animation did; and a steady cursor ends the layer, giving the
// cursor back to the grid (WebGL draws it again: no cursor-hidden).
for (const renderer of ["dom", "webgl"] as const) {
  test(`[${renderer}] a DECSCUSR with nothing printed redraws the blinking cursor in its new shape at once`, async ({
    page,
  }) => {
    if (renderer === "webgl") await drawWithWebgl(page);
    await page.goto("/");
    const terminal = await focusedTerminal(page);
    if (renderer === "webgl") await expect(terminal.locator(".term-grid")).toHaveClass(/\bterm-gpu-active\b/);
    const layer = terminal.locator(".term-cursor-blink");
    await run(
      terminal,
      String.raw`stty -echo; echo ready-$((6*7)); read a; printf '\033[5 q'; read b; printf '\033[3 q'; read c; printf '\033[2 q'; sleep 30`,
    );
    await expect(terminal).toContainText("ready-42", { timeout: 15_000 });
    const input = terminal.getByRole("textbox");

    await input.press("Enter");
    await expect(layer).toHaveAttribute("data-shape", "bar");
    await expect(layer).toHaveAttribute("data-kind", "line");
    const beforeUnderline = await runMs(terminal);
    await input.press("Enter");
    await expect(layer).toHaveAttribute("data-shape", "underline");
    expect(await runMs(terminal), "a bar becoming an underline keeps the blink's phase").toBeGreaterThanOrEqual(
      beforeUnderline,
    );

    await input.press("Enter");
    await expect(terminal.locator(".term-grid")).toHaveAttribute("data-cursor-blink", "false");
    await expect(layer).toHaveCount(0);
    await expect(terminal).not.toHaveClass(/\bcursor-hidden\b/);
  });
}
