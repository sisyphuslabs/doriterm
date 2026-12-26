import type { Page } from "@playwright/test";
import { agentRow, endAgent, startIdleShell } from "./agents.ts";
import { expect, test } from "./fixtures.ts";
import { routeHcSocket } from "./hc-socket.ts";
import { MACHINE_NAME } from "./machine.ts";
import { machineState, reconnect, STATE_BOUND_MS, switchTo } from "./machine-switch.ts";

// Temporary, never merged: how often a terminal whose machine is away shows "didn't open", and whether it opens by itself.
test.use({ serviceWorkers: "block" });
test.setTimeout(240_000);

interface Seen {
  readonly at: number;
  readonly what: string;
}
/** Writes down each change of what the page shows of the terminal, every 50 ms; the first view is marked. */
const watch = (page: Page, selector: string) =>
  page.evaluate((found) => {
    const seen: { at: number; what: string }[] = [];
    Reflect.set(globalThis, "qaSeen", seen);
    const from = performance.now();
    const first = document.querySelector<HTMLElement>(found);
    if (first !== null) first.dataset["qaFirst"] = "yes";
    setInterval(() => {
      const view = document.querySelector<HTMLElement>(found);
      const text = view?.innerText ?? "";
      const words = document.body.innerText;
      const what = [
        view === null ? "no view" : view.dataset["qaFirst"] === "yes" ? "first view" : "NEW VIEW",
        text.includes("before-42") ? "picture" : "no picture",
        words.includes("This terminal didn't open") ? "DIDNT OPEN" : "",
      ].join(", ");
      if (seen.at(-1)?.what !== what) seen.push({ at: Math.round(performance.now() - from), what });
    }, 50);
  }, selector);
const seenBy = (page: Page): Promise<readonly Seen[]> => page.evaluate(() => Reflect.get(globalThis, "qaSeen"));

for (let run = 1; run <= Number(process.env["AWAY_RUNS"] ?? "15"); run += 1)
  test(`away ${run}`, async ({ page }) => {
    const socket = await routeHcSocket(page);
    const id = startIdleShell("machine", "fin");
    const selector = `[data-terminal="${MACHINE_NAME}/${id}"]`;
    const terminal = page.locator(selector);
    try {
      await page.goto("/");
      await agentRow(page, "fin", true).click({ timeout: 40_000 });
      await expect(terminal).toContainText("$", { timeout: 15_000 });
      await terminal.getByRole("textbox").focus();
      await page.keyboard.type("echo before-$((40+2))");
      await page.keyboard.press("Enter");
      await expect(terminal).toContainText("before-42", { timeout: 15_000 });
      const asked = (): boolean => {
        const sent = socket.sent();
        const last = (part: string): number => sent.findLastIndex((frame) => frame.includes(part));
        return last('"doriface-host"') > sent.findLastIndex((frame) => frame.endsWith("\r"));
      };
      await expect.poll(asked, { timeout: 15_000 }).toBe(true);
      await watch(page, selector);
      switchTo("drop");
      await expect.poll(machineState, { timeout: 15_000 }).toBe("unreachable");
      await socket.drop(true);
      await expect.poll(socket.refused, { timeout: 15_000 }).toBeGreaterThan(0);
      const attaches = (): number => socket.sent().filter((frame) => frame.includes("terminal.attach")).length;
      const before = attaches();
      socket.restore();
      await page.evaluate(() => window.dispatchEvent(new Event("online")));
      await expect.poll(attaches, { timeout: 30_000 }).toBeGreaterThan(before);
      await page.waitForTimeout(8_000);
      const away = await seenBy(page);

      reconnect();
      await expect.poll(machineState, { timeout: STATE_BOUND_MS + 25_000 }).toBe("connected");
      const back = Date.now();
      const open = await expect
        .poll(async () => (await terminal.count()) > 0 && (await terminal.innerText()).includes("$"), {
          timeout: 60_000,
        })
        .toBe(true)
        .then(
          () => true,
          () => false,
        );
      const openAfter = Date.now() - back;
      let types = false;
      if (open) {
        await terminal.getByRole("textbox").focus();
        await page.keyboard.type("echo after-$((40+2))");
        await page.keyboard.press("Enter");
        types = await expect(terminal)
          .toContainText("after-42", { timeout: 20_000 })
          .then(
            () => true,
            () => false,
          );
      }
      const all = await seenBy(page);
      const bad = away.some(({ what }) => what.includes("DIDNT OPEN"));
      const words = `${bad ? "SCREEN SHOWN" : "waited"} | ${open ? `opened by itself after ${openAfter} ms` : "STAYED CLOSED"} | ${types ? "takes keys" : "NO KEYS"}`;
      console.log(`AWAY ${words} | ${all.map(({ at, what }) => `${at} ${what}`).join(" ; ")}`);
      expect(open && types, words).toBe(true);
    } finally {
      reconnect();
      endAgent("machine", id);
    }
  });
