import { expect, test } from "./fixtures.ts";
import { MACHINE_NAME } from "./machine.ts";
import { newOn, reconnect } from "./machine-switch.ts";
import { endOwnTerminals } from "./own-terminals.ts";
import { machineConnected } from "./sidebar-seed.ts";

endOwnTerminals();
test.use({ serviceWorkers: "block", permissions: ["clipboard-read", "clipboard-write"] });

test("a remote application's OSC 52 reaches the viewer on Copy, not on arbitrary output", async ({ page }) => {
  reconnect();
  await machineConnected(MACHINE_NAME);
  await page.goto("/");
  await newOn(page).click({ force: true });
  const terminal = page.locator(`[data-terminal^="${MACHINE_NAME}/"]`).first();
  await expect(terminal).toContainText("$", { timeout: 30_000 });
  await terminal.getByRole("textbox").focus();
  const clipboard = () => page.evaluate(() => navigator.clipboard.readText());
  await page.evaluate(() => navigator.clipboard.writeText("before"));
  // Reproduce the wire format without installing Codex in CI. Read one byte in raw mode like a mouse-aware TUI.
  await page.keyboard.type(
    String.raw`stty raw -echo; printf '\033[?1002h\033]52;c;bm90LXJlcXVlc3RlZA==\007ready-%s\r\n' now; dd bs=1 count=1 >/dev/null 2>&1; printf '\033]52;c;cmVtb3Rl\007\033[?1002l'; stty sane`,
  );
  await page.keyboard.press("Enter");
  await expect(terminal).toContainText("ready-now");
  expect(await clipboard()).toBe("before");
  await page.keyboard.press("Control+c");
  await expect.poll(clipboard).toBe("remote");
});
