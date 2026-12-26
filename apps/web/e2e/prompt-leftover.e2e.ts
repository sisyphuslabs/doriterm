import { execFileSync } from "node:child_process";
import type { Locator } from "@playwright/test";
import { E2E_HOST_ENV } from "./config.ts";
import { expect, openNewTerminal, test } from "./fixtures.ts";
import { routeHcSocket } from "./hc-socket.ts";
import { endOwnTerminals } from "./own-terminals.ts";
import { readSavedEnv } from "./saved-env.ts";

// #3294: letters drawn ahead of the host's answer stayed on the next prompt line for up to a second. Every frame is
// looked at from the one that shows the command's output on, for longer than a drawn letter can live (EXPIRE_FLOOR_MS).
test.use({ serviceWorkers: "block" });
endOwnTerminals();

const WATCHED_MS = 1_500;
/** A relay's round trip: the rest of the echo, the output and the next prompt then arrive in one piece. */
const ROUND_TRIP_MS = 60;

const hc = (...args: string[]): string => {
  const { hc: bin, env } = readSavedEnv(E2E_HOST_ENV);
  return execFileSync(bin, args, { env: { ...process.env, ...env }, encoding: "utf8" });
};

/** The letters still drawn ahead in each frame that has any, from the first frame whose rows hold `output` alone. */
const leftovers = (terminal: Locator, output: string): Promise<string[]> =>
  terminal.evaluate(
    (element, { wanted, forMs }) =>
      new Promise<string[]>((done) => {
        const found: string[] = [];
        let start: number | undefined;
        const frame = (now: number): void => {
          const rows = [...element.querySelectorAll(".term-grid .term-row:not(.term-scrollback-row)")];
          if (start === undefined && rows.some((row) => row.textContent?.trimEnd() === wanted)) start = now;
          if (start !== undefined) {
            const drawn = [...element.querySelectorAll(".term-prediction-cell")].map((cell) => cell.textContent ?? "");
            if (drawn.length > 0) found.push(`${Math.round(now - start)} ms: ${drawn.join("")}`);
            if (now - start >= forMs) return done(found);
          }
          requestAnimationFrame(frame);
        };
        requestAnimationFrame(frame);
      }),
    { wanted: output, forMs: WATCHED_MS },
  );

for (const { after, first, command, act } of [
  {
    after: "a core restart",
    first: "for i in $(seq 1 60); do echo before-$i; done; echo ready",
    command: "echo c=$((40+2))",
    // The command is typed while the view attaches again, as in the issue: the wait is the scenario.
    act: async (terminal: Locator) => {
      hc("server", "restart");
      await terminal.page().waitForTimeout(2_000);
    },
  },
  {
    after: "a sidebar toggle, on a line that clears the screen",
    first: "clear; echo ready",
    command: "clear; echo c=$((40+2))",
    act: (terminal: Locator) => terminal.page().getByRole("button", { name: "Hide sidebar" }).click(),
  },
  {
    after: "a prompt near the top, on a line that clears the screen",
    first: "clear; echo ready",
    command: "clear; echo c=$((40+2))",
    act: () => Promise.resolve(),
  },
]) {
  test(`a command typed quickly after ${after}, leaves none of its letters on the next prompt line (#3294)`, async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const socket = await routeHcSocket(page);
    await page.goto("/");
    const terminal = await openNewTerminal(page);
    const input = terminal.getByRole("textbox");
    const ready = terminal.locator(".term-row", { hasText: /^ready\s*$/ });
    await input.focus();
    await page.keyboard.type(first);
    await page.keyboard.press("Enter");
    await expect(ready).toBeVisible({ timeout: 30_000 });
    socket.delay(ROUND_TRIP_MS);
    await act(terminal);
    await input.focus();
    const seen = leftovers(terminal, "c=42");
    await page.keyboard.type(command);
    await page.keyboard.press("Enter");
    expect(await seen).toEqual([]);
  });
}
