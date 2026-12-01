import type { Page } from "@playwright/test";
import { atRest } from "./at-rest.ts";
import { expect, test } from "./fixtures.ts";
import { fakeSoftKeyboard, key, keysBar, PHONE } from "./phone-key-bar.ts";

// A touch phone's keys are one panel whether the soft keyboard is up or down (#2499, #2778): two pills in one row —
// the scrolling Keys pill on the left and the fixed Actions pill (the mic and the keyboard toggle) on the right.
// Putting the keyboard down only puts the keyboard down; the panel keeps its structure, its keys' order and their look.
test.use({ serviceWorkers: "block", ...PHONE });

/** The keyboard's toggle in the Actions pill: Hide keyboard while it is up, Show keyboard while it is down. */
const TOGGLES = new Set(["Hide keyboard", "Show keyboard"]);

interface Panel {
  /** Every element under the panel, outside the icons' own drawing: its depth, tag, role and slot. */
  readonly structure: readonly string[];
  /** The panel's controls in document order, the toggle by its slot rather than its state's name. */
  readonly order: readonly string[];
  /** The fixed Actions pill's controls in order. */
  readonly actions: readonly string[];
  /** Each key's computed look, in the same order. */
  readonly styles: readonly string[];
  /** The panel's, pills' and scroller's drawn sizes, rounded to the px. */
  readonly size: string;
}

async function panel(page: Page): Promise<Panel> {
  await expect(keysBar(page)).toBeVisible();
  return keysBar(page).evaluate(
    (bar, toggles) => {
      const name = (el: Element): string => {
        const label = el.getAttribute("aria-label") ?? "";
        return toggles.includes(label) ? "keyboard toggle" : label;
      };
      const structure: string[] = [];
      const walk = (el: Element, depth: number): void => {
        structure.push(
          `${depth} ${el.tagName.toLowerCase()} ${el.getAttribute("role") ?? ""} ${el.getAttribute("data-slot") ?? ""}`,
        );
        if (el.tagName.toLowerCase() === "svg") return;
        for (const child of el.children) walk(child, depth + 1);
      };
      walk(bar, 0);
      const controls = [...bar.querySelectorAll("button, textarea, input")];
      const keysPill = bar.querySelector('[role="group"][aria-label="Keys"]');
      const actionsPill = bar.querySelector('[role="group"][aria-label="Actions"]');
      const actions = actionsPill === null ? [] : [...actionsPill.querySelectorAll("button")];
      const look = (el: Element): string => {
        const css = getComputedStyle(el);
        const box = el.getBoundingClientRect();
        return [
          name(el),
          `${Math.round(box.width)}x${Math.round(box.height)}`,
          css.backgroundColor,
          css.color,
          css.borderTopWidth,
          css.borderTopColor,
          css.borderRadius,
          css.fontFamily,
          css.fontSize,
          css.fontWeight,
          css.paddingLeft,
          css.paddingRight,
          css.boxShadow,
        ].join(" | ");
      };
      return {
        structure,
        order: controls.map((el) => (el.tagName.toLowerCase() === "button" ? name(el) : el.tagName.toLowerCase())),
        actions: actions.map(name),
        styles: controls.map(look),
        size: [bar, keysPill, actionsPill, bar.querySelector("[data-slot=terminal-keys-scroll]")]
          .map((el) => {
            const box = el?.getBoundingClientRect();
            return box === undefined ? "none" : `${Math.round(box.width)}x${Math.round(box.height)}`;
          })
          .join(", "),
      };
    },
    [...TOGGLES],
  );
}

test("at 390 the keys are one panel with the keyboard down and up: the same structure, order and look (#2499)", async ({
  page,
}) => {
  await fakeSoftKeyboard(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Agents" })).toBeVisible({ timeout: 20_000 });
  await page.getByRole("banner").getByRole("button", { name: "New tab" }).click();
  const terminal = page.locator("[data-terminal]");
  await expect(terminal).toContainText("$", { timeout: 15_000 });
  // The terminal slides in on New tab (#3024): boxes are read once it has landed.
  await atRest(page);

  // Down: the panel sits under the terminal, on the screen's bottom (no tabs bar, #2879), its toggle raising the keyboard.
  await expect(keysBar(page).getByRole("button", { name: "Show keyboard", exact: true })).toBeVisible();
  await expect(key(page, "Hide keyboard")).toHaveCount(0);
  const down = await panel(page);
  await expect(page.getByRole("navigation", { name: "Tabs in this space" })).toHaveCount(0);
  const [screen, bar] = await Promise.all([terminal.boundingBox(), keysBar(page).boundingBox()]);
  if (screen === null || bar === null) throw new Error("a box is missing");
  expect(screen.y + screen.height).toBeLessThanOrEqual(bar.y + 1);
  expect(Math.abs(bar.y + bar.height - 844)).toBeLessThanOrEqual(1);

  // Up: the same panel rides on the keyboard.
  await keysBar(page).getByRole("button", { name: "Show keyboard", exact: true }).click();
  await expect(keysBar(page).getByRole("button", { name: "Hide keyboard", exact: true })).toBeVisible();
  const up = await panel(page);
  expect(up.structure).toEqual(down.structure);
  expect(up.order).toEqual(down.order);
  expect(up.actions).toEqual(down.actions);
  expect(up.styles).toEqual(down.styles);
  expect(up.size).toEqual(down.size);
  // One bar: the scrolling strip (Paste in the person's row, Return and Switch session at its end), then the pinned
  // group, the mic and the keyboard's button, as the photo draws it (#3292); a fresh bar has no input card toggle.
  expect(up.actions).toEqual([expect.stringMatching(/^Dictate into /), "keyboard toggle"]);
  expect(up.order.slice(-4)).toEqual([
    "Return",
    "Switch session",
    expect.stringMatching(/^Dictate into /),
    "keyboard toggle",
  ]);
  expect(up.order).not.toContain("Type in a field");
  expect(up.order.filter((name) => name === "Paste")).toHaveLength(1);
  await expect(keysBar(page).getByRole("textbox")).toHaveCount(0);

  // Down again: only the keyboard went.
  await keysBar(page).getByRole("button", { name: "Hide keyboard", exact: true }).click();
  await expect(keysBar(page).getByRole("button", { name: "Show keyboard", exact: true })).toBeVisible();
  expect(await panel(page)).toEqual(down);
});
