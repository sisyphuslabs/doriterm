// A terminal ended from outside leaves one line in the workspace that says which terminal ended, when, and why, until
// the person dismisses it (#5285). The tab still goes, normal exits and closes stay silent, and a phone shows the line too.
import type { Page } from "@playwright/test";
import { crashProgram, startShell } from "./agents.ts";
import { expect, test } from "./fixtures.ts";
import { paneOf, type SeedSpace, seedSpaces } from "./layout-doc.ts";
import { MACHINE_NAME } from "./machine.ts";
import { hcOn } from "./machine-switch.ts";
import { endOwnTerminals } from "./own-terminals.ts";
import { rows } from "./sidebar-measure.ts";
import { tabs } from "./tab-strip.ts";

endOwnTerminals();
test.use({ serviceWorkers: "block" });

test.beforeEach(async ({ page }) => {
  // Every notice ever shown, including one that closed by itself before an assertion looked: nothing may say "ended" twice.
  await page.addInitScript(() => {
    const shown: string[] = [];
    Object.assign(window, { __endedToasts: shown });
    const seen = new Set<string>();
    new MutationObserver(() => {
      const region = document.querySelector('[role="region"][aria-label="Notifications"]');
      const text = region?.textContent ?? "";
      if (!text.includes("The terminal in view ended") || seen.has(text)) return;
      seen.add(text);
      shown.push(text);
    }).observe(document, { childList: true, subtree: true, characterData: true });
  });
});

const PHONE = { width: 390, height: 844 };
const ended = (page: Page) => page.locator("[data-ended-notice]");
const notice = (page: Page) => page.getByRole("region", { name: "Notifications" });
const noEndedToast = async (page: Page): Promise<void> => {
  expect(await page.evaluate<string[]>("window.__endedToasts")).toEqual([]);
};
const seed = (seeded: SeedSpace["tabs"]): void =>
  seedSpaces([{ id: "spc-web", name: "website", folder: "/tmp", tabs: seeded }]);

function startProgram(name: string, argv: readonly string[]): string {
  const out = hcOn("host", ["run", "--bg", "--name", name, "--label", "space=api", "--", ...argv]);
  const started: unknown = JSON.parse(out);
  if (typeof started !== "object" || started === null || !("address" in started)) throw new Error(out);
  return String(started.address);
}

/** Two shells in two tabs, the first in view with the keyboard and `ab` typed at its prompt. */
async function twoTabs(page: Page, prefix: string): Promise<{ readonly here: string; readonly next: string }> {
  const [here, next] = [startShell("host", `${prefix}-ended`), startShell("host", `${prefix}-next`)];
  seed([
    { id: "tb-here", name: "", terminal: here },
    { id: "tb-next", name: "", terminal: next },
  ]);
  await page.goto("/");
  await tabs(page).first().click();
  await expect(paneOf(page, here)).toContainText("$", { timeout: 15_000 });
  await paneOf(page, here).getByRole("textbox").focus();
  await page.keyboard.type("ab");
  await expect(paneOf(page, here)).toContainText("$ ab");
  return { here, next };
}

test("a shell killed with signal 9 leaves a line after a minute until dismissed, and its tab still goes", async ({
  page,
}) => {
  await page.clock.install({ time: new Date() });
  const { here, next } = await twoTabs(page, "sig9");
  crashProgram("host", here);
  await expect(paneOf(page, here)).toBeHidden({ timeout: 15_000 });
  await expect(tabs(page)).toHaveCount(1);
  const line = ended(page);
  await expect(line).toBeVisible({ timeout: 15_000 });
  await expect(line).toHaveText("sig9-ended ended just now: killed by signal 9");
  // It takes no keyboard focus, and the short toast is not shown beside it.
  expect(await line.evaluate((el) => el.contains(document.activeElement))).toBe(false);
  await noEndedToast(page);
  await page.clock.fastForward("01:00");
  await expect(line).toBeVisible();
  await expect(line).toHaveText("sig9-ended ended 1m ago: killed by signal 9");
  // Reachable and operable by keyboard, and it goes only then.
  const dismiss = line.getByRole("button", { name: "Dismiss" });
  await dismiss.focus();
  await expect(dismiss).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(line).toHaveCount(0);
  await expect(paneOf(page, next)).toBeVisible();
});

test("a lost holder leaves a line saying the terminal was lost", async ({ page }) => {
  const address = startShell("host", "holder-ended");
  seed([{ id: "tb-holder", name: "", terminal: address }]);
  await page.goto("/");
  await expect(paneOf(page, address)).toContainText("$", { timeout: 15_000 });
  await paneOf(page, address).getByRole("textbox").focus();
  await page.keyboard.type("ab");
  await expect(paneOf(page, address)).toContainText("$ ab");
  const status: unknown = JSON.parse(hcOn("host", ["server", "status", "--json"]));
  const holder = typeof status === "object" && status !== null ? Reflect.get(status, "holder") : undefined;
  const pid = typeof holder === "object" && holder !== null ? Reflect.get(holder, "pid") : undefined;
  if (typeof pid !== "number") throw new Error("the core named no holder pid");
  process.kill(pid, "SIGKILL");
  await expect(paneOf(page, address)).toBeHidden({ timeout: 15_000 });
  const line = ended(page);
  await expect(line).toBeVisible({ timeout: 15_000 });
  await expect(line).toHaveText("holder-ended ended just now: the terminal was lost");
  await noEndedToast(page);
});

test("a core and its holder lost together say it was no longer running after a restart", async ({ page }) => {
  test.setTimeout(120_000);
  const address = startShell("host", "restart-ended");
  seed([{ id: "tb-restart", name: "", terminal: address }]);
  await page.goto("/");
  await expect(paneOf(page, address)).toContainText("$", { timeout: 15_000 });
  await paneOf(page, address).getByRole("textbox").focus();
  await page.keyboard.type("ab");
  await expect(paneOf(page, address)).toContainText("$ ab");
  const status: unknown = JSON.parse(hcOn("host", ["server", "status", "--json"]));
  const corePid = typeof status === "object" && status !== null ? Reflect.get(status, "pid") : undefined;
  const holder = typeof status === "object" && status !== null ? Reflect.get(status, "holder") : undefined;
  const holderPid = typeof holder === "object" && holder !== null ? Reflect.get(holder, "pid") : undefined;
  if (typeof corePid !== "number" || typeof holderPid !== "number")
    throw new Error("the core named no core/holder pid");
  process.kill(holderPid, "SIGKILL");
  process.kill(corePid, "SIGKILL");
  // The next hc call starts the core again; its startup sees the lost holder and records stopped_by_restart.
  await expect
    .poll(
      () => {
        try {
          hcOn("host", ["server", "start"]);
          return true;
        } catch {
          return false;
        }
      },
      { timeout: 20_000 },
    )
    .toBe(true);
  const line = ended(page);
  await expect(line).toBeVisible({ timeout: 30_000 });
  await expect(line).toHaveText(/^restart-ended ended .*: it was no longer running after a restart$/);
  await expect(paneOf(page, address)).toBeHidden({ timeout: 30_000 });
  await noEndedToast(page);
});

test("two endings before dismissal show the newest with a count, and the detail names both", async ({ page }) => {
  const first = startShell("host", "two-first");
  const second = startShell("host", "two-second");
  seed([
    { id: "tb-first", name: "", terminal: first },
    { id: "tb-second", name: "", terminal: second },
  ]);
  await page.goto("/");
  await tabs(page).first().click();
  await expect(paneOf(page, first)).toContainText("$", { timeout: 15_000 });
  await paneOf(page, first).getByRole("textbox").focus();
  await page.keyboard.type("ab");
  await expect(paneOf(page, first)).toContainText("$ ab");
  crashProgram("host", first);
  await expect(paneOf(page, second)).toContainText("$", { timeout: 15_000 });
  await paneOf(page, second).getByRole("textbox").focus();
  await page.keyboard.type("cd");
  await expect(paneOf(page, second)).toContainText("$ cd");
  crashProgram("host", second);
  const line = ended(page);
  await expect(line).toBeVisible({ timeout: 15_000 });
  await expect(line).toHaveText(/^two-second ended just now: killed by signal 9 \(\+1 earlier\)$/);
  expect(await line.getAttribute("title")).toBe(
    "two-second ended just now: killed by signal 9. two-first ended just now: killed by signal 9.",
  );
  await line.getByRole("button", { name: "Dismiss" }).click();
  await expect(line).toHaveCount(0);
});

test("a program that exits by itself leaves no line", async ({ page }) => {
  const { here, next } = await twoTabs(page, "exit");
  await page.keyboard.press("Control+u");
  await page.keyboard.type("exit");
  await page.keyboard.press("Enter");
  await expect(paneOf(page, here)).toBeHidden({ timeout: 15_000 });
  await expect(paneOf(page, next)).toBeVisible();
  await expect(ended(page)).toHaveCount(0);
});

test("a program ended by Ctrl+C leaves no line", async ({ page }) => {
  const here = startProgram("ctrl-c-ended", ["sh", "-c", "sleep 600"]);
  const next = startShell("host", "ctrl-c-next");
  seed([
    { id: "tb-here", name: "", terminal: here },
    { id: "tb-next", name: "", terminal: next },
  ]);
  await page.goto("/");
  await tabs(page).first().click();
  const view = paneOf(page, here);
  await expect(view.getByRole("textbox")).toBeVisible({ timeout: 15_000 });
  await view.getByRole("textbox").focus();
  await page.keyboard.press("Control+c");
  await expect(view).toBeHidden({ timeout: 15_000 });
  await expect(paneOf(page, next)).toBeVisible();
  await expect(ended(page)).toHaveCount(0);
});

test("closing a terminal here leaves no line", async ({ page }) => {
  const { here, next } = await twoTabs(page, "closing");
  await page.getByRole("button", { name: "Session actions for closing-ended" }).click();
  await page.getByRole("menuitem", { name: "End session…" }).click();
  await page.getByRole("dialog", { name: "End closing-ended?" }).getByRole("button", { name: "End session" }).click();
  await expect(paneOf(page, here)).toBeHidden({ timeout: 15_000 });
  await expect(paneOf(page, next)).toBeVisible();
  await expect(ended(page)).toHaveCount(0);
});

test("a terminal another device closes leaves no line, and today's short notice still says it ended", async ({
  page,
}) => {
  const { here } = await twoTabs(page, "remote");
  hcOn("host", ["kill", here]);
  hcOn("host", ["rm", here]);
  await expect(paneOf(page, here)).toBeHidden({ timeout: 15_000 });
  await expect(ended(page)).toHaveCount(0);
  await expect(notice(page)).toContainText("The terminal in view ended", { timeout: 15_000 });
});

test("a tab taken out of the layout leaves no line while its terminal keeps running", async ({ page }) => {
  const here = startShell("host", "layout-ended");
  const next = startShell("host", "layout-next");
  seed([
    { id: "tb-here", name: "", terminal: here },
    { id: "tb-next", name: "", terminal: next },
  ]);
  await page.goto("/");
  await tabs(page).first().click();
  await expect(paneOf(page, here)).toContainText("$", { timeout: 15_000 });
  seed([{ id: "tb-next", name: "", terminal: next }]);
  await expect(paneOf(page, here)).toBeHidden({ timeout: 15_000 });
  await expect(ended(page)).toHaveCount(0);
  const record: unknown = JSON.parse(hcOn("host", ["get", here, "--json"]));
  expect(typeof record === "object" && record !== null ? Reflect.get(record, "state") : undefined).toBe("live");
});

test("a terminal on another computer names that computer in its line", async ({ page }) => {
  const local = startShell("machine", "remote-ended");
  const address = `${MACHINE_NAME}/${local}`;
  seedSpaces(
    [
      {
        id: "spc-remote",
        name: "remote-space",
        folder: "/tmp",
        tabs: [{ id: "tb-remote", name: "", terminal: local }],
      },
    ],
    MACHINE_NAME,
  );
  await page.goto("/");
  await expect(page.getByRole("region", { name: "Spaces" })).toBeVisible({ timeout: 20_000 });
  const group = page.getByRole("region", { name: "Spaces" }).getByRole("region", { name: MACHINE_NAME, exact: true });
  await rows(group).filter({ hasText: "remote-space" }).click();
  const tab = page.getByRole("tablist", { name: "Tabs" }).getByRole("tab");
  await expect(tab).toHaveCount(1, { timeout: 15_000 });
  await tab.first().click();
  await expect(paneOf(page, address)).toContainText("$", { timeout: 15_000 });
  await paneOf(page, address).getByRole("textbox").focus();
  await page.keyboard.type("ab");
  await expect(paneOf(page, address)).toContainText("$ ab");
  crashProgram("machine", local);
  await expect(paneOf(page, address)).toBeHidden({ timeout: 15_000 });
  const line = ended(page);
  await expect(line).toBeVisible({ timeout: 15_000 });
  await expect(line).toHaveText(`remote-ended on ${MACHINE_NAME} ended just now: killed by signal 9`);
});

test("at phone width the line sits under the header and Dismiss works from the keyboard", async ({ page }) => {
  await page.setViewportSize(PHONE);
  const address = startShell("host", "phone-ended");
  seed([{ id: "tb-phone", name: "", terminal: address }]);
  await page.goto("/?v=spaces");
  await page
    .getByRole("button", { name: /^website\b/ })
    .first()
    .click();
  const row = page.locator('[data-slot="space-tabs"]').getByRole("button", { name: /phone-ended/ });
  await expect(row).toBeVisible({ timeout: 20_000 });
  await row.click();
  const view = page.locator(`[data-terminal="${address}"]`);
  await expect(view).toContainText("$", { timeout: 15_000 });
  await view.getByRole("textbox").focus();
  await page.keyboard.type("ab");
  await expect(view).toContainText("$ ab");
  crashProgram("host", address);
  await expect(view).toHaveCount(0, { timeout: 15_000 });
  const line = ended(page);
  await expect(line).toBeVisible({ timeout: 15_000 });
  await expect(line).toContainText("phone-ended ended just now: killed by signal 9");
  await expect(line).not.toContainText("earlier");
  expect(await line.evaluate((el) => el.contains(document.activeElement))).toBe(false);
  const dismiss = line.getByRole("button", { name: "Dismiss" }).first();
  await dismiss.focus();
  await page.keyboard.press("Enter");
  await expect(line).toHaveCount(0);
});
