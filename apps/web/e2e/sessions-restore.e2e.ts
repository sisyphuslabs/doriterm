// Design screen 7: after a machine's core restarts, Sessions lists the terminals that stopped there and restores them.
// A shell re-runs; any other command is typed at the new prompt and not run (contract open question 3).
import type { Page } from "@playwright/test";
import { routeHcSocket } from "./hc-socket.ts";
import { holdRunAnswer } from "./run-answer.ts";
import { isJsonObject } from "@doriface/protocol";
import { startShell } from "./agents.ts";
import { expect, test } from "./fixtures.ts";
import { MACHINE_NAME } from "./machine.ts";
import { hcOn, machineRow, OFFLINE_TEST_TIMEOUT_MS, reconnect, REDIAL_BOUND_MS, switchTo } from "./machine-switch.ts";

test.use({ serviceWorkers: "block" });

function startCommand(name: string, argv: readonly string[]): void {
  hcOn("machine", ["run", "--bg", "--name", name, "--label", "space=api", "--", ...argv]);
}

/** The machine core's live programs, by argv[0], as hc's terminal.list reports them. */
function livePrograms(): readonly string[] {
  const call = { jsonrpc: "2.0", id: 1, method: "terminal.list", params: {} };
  const reply: unknown = JSON.parse(
    hcOn("machine", ["connect"], `${JSON.stringify(call)}\n`)
      .trim()
      .split("\n")[0] ?? "null",
  );
  const result = isJsonObject(reply) && isJsonObject(reply["result"]) ? reply["result"]["terminals"] : undefined;
  if (!Array.isArray(result)) throw new Error(`terminal.list answered ${JSON.stringify(reply)}`);
  return result.flatMap((terminal) =>
    isJsonObject(terminal) && terminal["state"] === "live" && Array.isArray(terminal["argv"])
      ? [String(terminal["argv"][0])]
      : [],
  );
}

async function stoppedSessions(page: Page) {
  test.setTimeout(OFFLINE_TEST_TIMEOUT_MS);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await expect(machineRow(page)).toContainText("connected", { timeout: 30_000 });
  startShell("machine", "restore-shell");
  startCommand("restore-sleep", ["sleep", "600"]);
  startShell("machine", "restore-last");
  // None is an agent, so the machine core confirms all three are running (#3408).
  await expect.poll(() => livePrograms().toSorted(), { timeout: 15_000 }).toEqual(["env", "env", "sleep"]);

  switchTo("off");
  reconnect();
  await expect(machineRow(page)).toContainText("connected", { timeout: REDIAL_BOUND_MS });

  await page.getByRole("button", { name: "Command palette" }).click();
  await page.getByRole("combobox").fill("Open Sessions");
  await page.keyboard.press("Enter");
  const sessions = page
    .getByRole("region", { name: "Sessions" })
    .or(page.locator("section[aria-labelledby='sessions-title']"));
  await expect(sessions).toContainText(`${MACHINE_NAME} restarted`, { timeout: 15_000 });
  await expect(sessions).toContainText("sleep 600");
  await expect(sessions).toContainText("typed at the prompt, not run");
  return sessions;
}

test("a restart's stopped terminals are listed and restored; a non-shell command is typed, never run", async ({
  page,
}) => {
  const sessions = await stoppedSessions(page);
  await sessions.getByRole("button", { name: /^Restore all/ }).click();
  await expect(page.getByText("Nothing to restore")).toBeVisible({ timeout: 15_000 });
  await expect.poll(() => livePrograms().length).toBe(3);
  // The deploy-shaped command came back as a shell with the command typed, so no live program is that command.
  expect(livePrograms()).not.toContain("sleep");
});

test("a failed second restore offers only unstarted sessions for retry", async ({ page }) => {
  const link = await routeHcSocket(page);
  const sessions = await stoppedSessions(page);
  const available = sessions.getByRole("button", { name: "Restore", exact: true });
  await expect(available).toHaveCount(3);
  const runs = () => link.sent().filter((frame) => frame.includes('"method":"terminal.run"')).length;
  const before = runs();
  const releaseFirst = holdRunAnswer(link);
  await sessions.getByRole("button", { name: /^Restore all/ }).click();
  await expect.poll(runs).toBe(before + 1);
  const rejectSecond = link.hold("terminal.run");
  releaseFirst();
  await expect.poll(runs).toBe(before + 2);
  rejectSecond(true);
  await expect(page.getByText("Restore stopped")).toBeVisible();
  await expect(available).toHaveCount(2);
  await sessions.getByRole("button", { name: /^Restore all/ }).click();
  await expect(page.getByText("Nothing to restore")).toBeVisible();
  await expect.poll(() => livePrograms().length).toBe(3);
  expect(runs()).toBe(before + 4);
  expect(livePrograms()).not.toContain("sleep");
});

// Read from the code before: over a relay the request was carried on once the line was back, long after the press (#5294).
test("Restore says why while the line is down, starts nothing then or later, and once when pressed again (#5294)", async ({
  page,
}) => {
  const link = await routeHcSocket(page);
  const sessions = await stoppedSessions(page);
  const each = sessions.getByRole("button", { name: "Restore", exact: true });
  const all = sessions.getByRole("button", { name: /^Restore all/ });
  await expect(each).toHaveCount(3);
  const runs = () => link.sent().filter((frame) => frame.includes('"method":"terminal.run"')).length;
  const before = runs();
  const reason = page.getByRole("heading", { name: /^Not connected to \S+$/ });

  await link.drop(true);
  // Marked unavailable, so Playwright would wait for them; a person can press them.
  await each.first().click({ force: true });
  await expect(reason).toBeVisible();
  await expect(all).toHaveAttribute("data-disabled", "");
  await all.click({ force: true });
  await expect(each).toHaveCount(3);

  link.restore();
  await expect(all).not.toHaveAttribute("aria-disabled", "true", { timeout: REDIAL_BOUND_MS });
  await expect(reason).toHaveCount(0);
  await expect(machineRow(page)).toContainText("connected", { timeout: REDIAL_BOUND_MS });
  expect(runs()).toBe(before);
  expect(livePrograms()).toEqual([]);

  await each.first().click();
  await expect(each).toHaveCount(2);
  await expect.poll(() => livePrograms().length).toBe(1);
  expect(runs()).toBe(before + 1);
});
