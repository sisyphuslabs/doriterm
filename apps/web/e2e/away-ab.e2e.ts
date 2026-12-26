import type { Page } from "@playwright/test";
import { agentRow, endAgent, startIdleShell } from "./agents.ts";
import { expect, test } from "./fixtures.ts";
import { routeHcSocket } from "./hc-socket.ts";
import { MACHINE_NAME } from "./machine.ts";
import { machineState, reconnect, switchTo } from "./machine-switch.ts";

// Temporary, never merged: what a person is left with when the page is back before the other computer, in two versions.
test.use({ serviceWorkers: "block" });
test.setTimeout(300_000);

const VERSION = process.env["AB_VERSION"] ?? "?";
const SIZE = process.env["AB_SIZE"] ?? "desktop";
/** natural; forced: the page draws before the list with the other computer's terminals; typed: a command while it is away. */
const KIND = process.env["AB_KIND"] ?? "natural";
const NOTICES = "[data-held-input], [data-unsent-input]";

const yes = (check: Promise<unknown>): Promise<boolean> =>
  check.then(
    () => true,
    () => false,
  );
const saysUnopened = (page: Page): Promise<boolean> => page.getByText("This terminal didn't open").first().isVisible();

for (let run = 1; run <= Number(process.env["AB_RUNS"] ?? "12"); run += 1)
  test(`${KIND} ${run}`, async ({ page }) => {
    if (SIZE === "phone") await page.setViewportSize({ width: 390, height: 844 });
    const socket = await routeHcSocket(page);
    const id = startIdleShell("machine", "fin");
    const terminal = page.locator(`[data-terminal="${MACHINE_NAME}/${id}"]`);
    const text = async (): Promise<string> => ((await terminal.count()) > 0 ? terminal.first().innerText() : "");
    const enter = async (command: string): Promise<void> => {
      await terminal.getByRole("textbox").focus({ timeout: 5_000 });
      await page.keyboard.type(command);
      await page.keyboard.press("Enter");
    };
    try {
      await page.goto("/");
      await agentRow(page, "fin", true).click({ timeout: 40_000 });
      await expect(terminal).toContainText("$", { timeout: 15_000 });
      await enter("echo before-$((40+2))");
      await expect(terminal).toContainText("before-42", { timeout: 15_000 });
      // v0.1.156 does not ask behind a key: both versions get the same rest.
      await page.waitForTimeout(3_000);
      switchTo("drop");
      await expect.poll(machineState, { timeout: 15_000 }).toBe("unreachable");
      await socket.drop(true);
      await expect.poll(socket.refused, { timeout: 15_000 }).toBeGreaterThan(0);
      const attaches = (): number => socket.sent().filter((frame) => frame.includes("terminal.attach")).length;
      const before = attaches();
      const release = KIND === "forced" ? socket.holdFromHost('"snapshot"') : undefined;
      socket.restore();
      await page.evaluate(() => window.dispatchEvent(new Event("online")));
      if (release === undefined) await expect.poll(attaches, { timeout: 30_000 }).toBeGreaterThan(before);
      else {
        await page.waitForTimeout(1_500);
        release();
      }
      let typedAt = 0;
      if (KIND === "typed") {
        await page.waitForTimeout(1_000);
        if (await yes(enter("echo typed-$((40+3))"))) typedAt = Date.now();
      }
      await page.waitForTimeout(8_000);
      const screen = await saysUnopened(page);
      let told = await page.locator(NOTICES).filter({ visible: true }).count();

      reconnect();
      await expect.poll(machineState, { timeout: 60_000 }).toBe("connected");
      const back = Date.now();
      const itself = await yes(
        expect
          .poll(async () => !(await saysUnopened(page)) && (await text()).includes("$"), { timeout: 40_000 })
          .toBe(true),
      );
      const after = ((Date.now() - back) / 1_000).toFixed(1);
      told += await page.locator(NOTICES).filter({ visible: true }).count();
      let how = `BY ITSELF after ${after} s`;
      if (!itself) {
        await page.getByRole("button", { name: "Try again" }).first().click({ timeout: 5_000 });
        const opened = await yes(expect.poll(text, { timeout: 30_000 }).toContain("$"));
        how = opened ? "ONLY WITH TRY AGAIN" : "TRY AGAIN DID NOT OPEN IT";
      }
      const typeOn = page.getByRole("button", { name: /^Type on/u }).first();
      const held = await typeOn.isVisible();
      if (held) await typeOn.click();
      const keys =
        (await yes(enter("echo after-$((40+4))"))) &&
        (await yes(expect.poll(text, { timeout: 30_000 }).toContain("after-44")));
      const ran = (await text()).includes("typed-43");
      const typed =
        typedAt === 0
          ? KIND === "typed"
            ? "nowhere to type"
            : "-"
          : `${ran ? "ran" : "did not run"}, ${told > 0 ? "told" : "NOT TOLD"}`;
      const row = [
        VERSION,
        SIZE,
        KIND,
        screen ? "screen shown" : "waited",
        how,
        keys ? "takes keys" : "NO KEYS",
        typed,
        held ? "held" : "",
      ];
      console.log(`AB | ${row.join(" | ")}`);
    } finally {
      reconnect();
      endAgent("machine", id);
    }
  });
