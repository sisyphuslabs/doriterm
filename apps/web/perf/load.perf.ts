// The two waits before a person can type (#4554): the first load of a terminal's own address, from the navigation to its
// painted prompt, and a dropped connection, from the drop to the painted output of a command typed right after it. The
// drop leaves the network up, so the second is the app's own redial, attach and draw.
import { startShell } from "../e2e/agents.ts";
import { atRest } from "../e2e/at-rest.ts";
import { routeHcSocket } from "../e2e/hc-socket.ts";
import { endOwnTerminals } from "../e2e/own-terminals.ts";
import { openPhoneTerminal } from "../e2e/phone-key-bar.ts";
import type { Page } from "@playwright/test";
import { measure } from "./measure.ts";
import { test } from "./phone-test.ts";

endOwnTerminals();

/**
 * Call before the text can show, on every document from now on: `__shownAt` resolves to the page time of the first
 * painted frame whose terminal shows `text`. WebGL keeps its rows out of the DOM until output goes quiet, so the screen
 * hook (use-terminal-attach.ts) is read as well as the grid.
 */
function watchFor(text: string): void {
  const shownAt = new Promise<number>((resolve, reject) => {
    const deadline = performance.now() + 60_000;
    const look = (): void => {
      const screens = Object.values((Reflect.get(window, "__dorifaceTerminalScreens") ?? {}) as object);
      const grid = document.querySelector("[data-terminal] .term-grid")?.textContent ?? "";
      if (!grid.includes(text) && !screens.some((screen: () => string) => screen().includes(text))) {
        if (performance.now() > deadline) reject(new Error(`the terminal never showed ${text}`));
        else requestAnimationFrame(look);
        return;
      }
      const channel = new MessageChannel();
      channel.port1.addEventListener("message", () => resolve(performance.now()), { once: true });
      channel.port1.start();
      channel.port2.postMessage(null);
    };
    requestAnimationFrame(look);
  });
  Reflect.set(window, "__shownAt", shownAt);
}
const shownAt = (page: Page): Promise<number> =>
  page.evaluate(() => Reflect.get(window, "__shownAt") as Promise<number>);

test("cold-load", async ({ page }) => {
  const address = startShell("host", "cold");
  // A document of the same origin that loads nothing of the app, for the recording to start in.
  await page.goto("/robots.txt");
  await page.addInitScript(watchFor, "$");
  // The probe starts with the document it measures: recording turned on before the navigation ends with the old one.
  await page.addInitScript(() => {
    const probe = Reflect.get(window, "perfProbe") as { recording: boolean; start(): void };
    probe.recording = true;
    probe.start();
  });
  await measure(page, "cold-load", async () => {
    await page.goto(`/?t=${encodeURIComponent(`local:${address}`)}`);
    return { readyMs: await shownAt(page) };
  });
});

test("reconnect", async ({ page }) => {
  const socket = await routeHcSocket(page);
  await openPhoneTerminal(page, 393);
  await atRest(page);
  await page.evaluate(watchFor, "back-3");
  await measure(page, "reconnect", async () => {
    const dropped = await page.evaluate(() => performance.now());
    await socket.drop(false);
    await page.keyboard.type("echo back-$((1+2))");
    await page.keyboard.press("Enter");
    return { readyMs: (await shownAt(page)) - dropped };
  });
});
