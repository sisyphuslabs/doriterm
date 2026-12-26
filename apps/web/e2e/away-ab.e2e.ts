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

/** The answer to events.subscribe, which has the terminals of a computer that is away; terminal.list leaves them out. */
const isFullList = (frame: string): boolean =>
  frame.includes('"terminals"') && frame.includes('"seq"') && frame.includes('"channel"');
/** When a typed command had run and when a notice first stood there, by the page's own clock, looked at every 50 ms. */
const watchTyped = (page: Page, selector: string): Promise<void> =>
  page.evaluate(
    ([found, notices]) => {
      const seen = { typed: performance.now(), ran: 0, told: 0, words: "" };
      Reflect.set(globalThis, "qaTyped", seen);
      setInterval(() => {
        const text = document.querySelector<HTMLElement>(found ?? "")?.innerText ?? "";
        if (seen.ran === 0 && text.includes("typed-43")) seen.ran = performance.now();
        const notice = [...document.querySelectorAll<HTMLElement>(notices ?? "")].find(
          (item) => item.getClientRects().length > 0,
        );
        if (seen.told === 0 && notice !== undefined) {
          seen.told = performance.now();
          seen.words = notice.innerText.replaceAll(/\s+/g, " ").slice(0, 90);
        }
      }, 50);
    },
    [selector, NOTICES],
  );
const ageOf = (page: Page): Promise<string> =>
  page.evaluate(() => {
    const seen: { typed: number; ran: number; told: number; words: string } = Reflect.get(globalThis, "qaTyped");
    const s = (at: number): string => ((at - seen.typed) / 1_000).toFixed(1);
    return `${seen.ran === 0 ? "did not run" : `ran ${s(seen.ran)} s old`}, ${seen.told === 0 ? "NO NOTICE" : `told after ${s(seen.told)} s: ${seen.words}`}`;
  });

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
      const release = KIND === "forced" ? socket.holdFromHost(isFullList) : undefined;
      socket.restore();
      await page.evaluate(() => window.dispatchEvent(new Event("online")));
      if (release === undefined) await expect.poll(attaches, { timeout: 30_000 }).toBeGreaterThan(before);
      else {
        await page.waitForTimeout(1_500);
        release();
      }
      let typedAt = 0;
      if (KIND.startsWith("typed")) {
        await page.waitForTimeout(1_000);
        if (await yes(enter("echo typed-$((40+3))"))) {
          typedAt = Date.now();
          await watchTyped(page, `[data-terminal="${MACHINE_NAME}/${id}"]`);
        }
      }
      await page.waitForTimeout(KIND === "typed20" ? 20_000 : 8_000);
      const screen = await saysUnopened(page);

      reconnect();
      await expect.poll(machineState, { timeout: 60_000 }).toBe("connected");
      const back = Date.now();
      const itself = await yes(
        expect
          .poll(async () => !(await saysUnopened(page)) && (await text()).includes("$"), { timeout: 40_000 })
          .toBe(true),
      );
      const after = ((Date.now() - back) / 1_000).toFixed(1);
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
      // The watcher looks every 50 ms: it gets time for one more look, and the finished screen itself is the proof.
      const proven = async (): Promise<string> => {
        await page.waitForTimeout(500);
        const lines = (await text())
          .split("\n")
          .map((line) => line.trim())
          .filter(Boolean);
        const count = lines.filter((line) => line === "typed-43").length;
        const shown =
          count === 1
            ? "on the screen once"
            : `ON THE SCREEN ${count} TIMES: ${lines.slice(-8).join(" / ").slice(0, 300)}`;
        return `${shown}, ${await ageOf(page)}`;
      };
      const typed = typedAt === 0 ? (KIND.startsWith("typed") ? "nowhere to type" : "-") : await proven();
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
