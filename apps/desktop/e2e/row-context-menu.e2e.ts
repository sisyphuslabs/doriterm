import { _electron as electron, expect, test, type ElectronApplication } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { MAC_INSET_CSS, MAC_TITLEBAR_CSS } from "../src/config/window.ts";
import { appRegionAt } from "./app-region.ts";
import { launchOptions } from "./launch.ts";
import { endScratchApp, type ScratchApp, scratchApp } from "./scratch-app.ts";

/** An agent between turns: it reports idle over OSC 7501 and waits, so the Agents list has a row for it (#3408). */
const IDLE = "printf '\\033]7501;state=idle\\033\\\\'; sleep 600; :";

// In the app a right-click on a sidebar row opens the row's own menu, as in a browser (#699): the row lies outside every
// drag region, which on macOS would take the press before the page sees it. Other platforms get the macOS sheets added.

let scratch: ScratchApp | undefined;
let launched: ElectronApplication | undefined;

test.beforeAll(async () => {
  scratch = scratchApp("sh");
  launched = await electron.launch(await launchOptions([`--user-data-dir=${scratch.profile}`], { env: scratch.env }));
});

test.afterAll(() => endScratchApp(launched, scratch));

test("right-clicking an agent row in the app opens its menu, and Rename… asks for the new name (#699)", async () => {
  if (launched === undefined) throw new Error("the app did not launch");
  const page = await launched.firstWindow();
  await page.waitForSelector("#root > *");
  if (process.platform !== "darwin") {
    await launched.evaluate(
      async ({ BrowserWindow }, sheets) => {
        const contents = BrowserWindow.getAllWindows()[0]?.webContents;
        if (contents === undefined) throw new Error("no window");
        await Promise.all(sheets.map((sheet) => contents.insertCSS(sheet)));
      },
      [MAC_TITLEBAR_CSS, MAC_INSET_CSS],
    );
  }
  await page.getByRole("button", { name: "Use this computer" }).click();
  const sidebar = page.getByRole("complementary", { name: "Workspace" });
  await expect(sidebar).toBeVisible({ timeout: 30_000 });
  if (scratch === undefined) throw new Error("no scratch session");
  const { env } = scratch;
  execFileSync(env["HC_BIN"] ?? "hc", ["run", "--bg", "--no-parent", "--name", "row-menu", "--", "sh", "-c", IDLE], {
    env,
  });
  const row = sidebar.getByRole("region", { name: "Agents", exact: true }).locator("button:not([aria-label])").first();
  await expect(row).toBeVisible({ timeout: 30_000 });
  const box = await row.boundingBox();
  if (box === null) throw new Error("no agent row on screen");
  const middle = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  expect(await page.evaluate(appRegionAt, middle), "the row takes its own presses").not.toBe("drag");

  await row.click({ button: "right" });
  const menu = page.getByRole("menu");
  await expect(menu.getByRole("menuitem")).toHaveText(["Pin to top", "Rename…", "End session…"]);
  await menu.getByRole("menuitem", { name: "Rename…" }).click();
  const dialog = page.getByRole("dialog", { name: /^Rename / });
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
});
