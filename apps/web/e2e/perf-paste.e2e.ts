import { expect, type Page, test } from "@playwright/test";
import { pasteBlock } from "../perf/typing.ts";

async function measurePaste(page: Page, rows?: string[]) {
  const start = Date.now();
  await page.clock.install({ time: start });
  await page.clock.pauseAt(start + 1000);
  await page.setContent(`
    <div data-terminal><div class="term-grid"></div><textarea>${rows ? "" : "PASTE-END"}</textarea></div>
    <div role="dialog"><button>Paste</button></div>`);
  await page.locator(".term-grid").evaluate((grid, output) => {
    const button = document.querySelector("button");
    if (!button) throw new Error("missing Paste button");
    document.addEventListener("paste", (event) => {
      const text = event.clipboardData?.getData("text/plain");
      if (!text) throw new Error("missing clipboard text");
      button.addEventListener("click", () => {
        for (const line of output ?? [text]) {
          const row = document.createElement("div");
          row.className = "term-row";
          row.textContent = line;
          grid.append(row);
        }
        button.hidden = true;
      });
    });
  }, rows);
  async function advance() {
    await expect(page.getByRole("button")).toBeHidden();
    await page.clock.runFor(32);
    await page.clock.fastForward(60_001);
  }
  const [sample] = await Promise.all([pasteBlock(page, page.locator("[data-terminal]")), advance()]);
  return sample;
}

test("a full command echo and a marker in the input field are not printed output (#4558)", async ({ page }) => {
  await expect(measurePaste(page)).rejects.toThrow("the terminal never printed PASTE-END");
});

test("a gap in the marker is not a row wrap (#4558)", async ({ page }) => {
  await expect(measurePaste(page, ["PASTE -END"])).rejects.toThrow("the terminal never printed PASTE-END");
});

for (const tail of [
  ["echo PASTE$ -END", `${"$ ".repeat(16)}PAST`, "E-END", "$"],
  ["echo PA$ STE-END", `${"$ ".repeat(15)}PASTE-`, "END", "$"],
]) {
  test(`one wrapped marker after '${tail[0]}' completes the paste (#4558)`, async ({ page }) => {
    const sample = await measurePaste(page, tail);
    expect(sample.keyMs).toHaveLength(1);
  });
}
