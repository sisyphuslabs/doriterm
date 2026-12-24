import { expect, openNewTerminal, test } from "./fixtures.ts";

test.use({ serviceWorkers: "block" });

test("opening the command palette draws nothing of the workspace again", async ({ page }) => {
  await page.goto("/");
  await openNewTerminal(page);
  const address = await (await openNewTerminal(page)).getAttribute("data-terminal");
  // Loaded again, so that nothing the New tab menu left behind is still settling.
  await page.reload();
  const terminal = page.locator(`[data-terminal="${address}"]`);
  await expect(terminal).toContainText("$", { timeout: 15_000 });
  await expect(terminal.getByRole("textbox")).toBeFocused();

  // React gives an element a new props object whenever its component draws again.
  const drawn = await page.evaluateHandle(() => {
    const elements = [...document.querySelectorAll("#root *")];
    // The same key on every element of the page.
    const key = elements.flatMap(Object.keys).find((name) => name.startsWith("__reactProps$")) ?? "";
    const before = elements.map((element) => ({ element, props: Reflect.get(element, key) as unknown }));
    return {
      known: before.filter((each) => each.props !== undefined).length,
      again: () =>
        before
          .filter((each) => Reflect.get(each.element, key) !== each.props)
          .map(({ element }) => element.outerHTML.slice(0, 80)),
    };
  });
  // Without React's props on the elements the check below would say nothing.
  expect(await drawn.evaluate(({ known }) => known)).toBeGreaterThan(100);
  await page.keyboard.press("Control+Shift+P");
  await expect(page.getByRole("combobox", { name: "Command" })).toBeFocused();
  expect(await drawn.evaluate(({ again }) => again())).toEqual([]);
});
