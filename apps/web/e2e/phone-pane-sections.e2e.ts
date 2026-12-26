// Every kind of content is one pane (#3330): the phone's Sessions opens in the phone's pane frame with its kind's body,
// and Sessions' Peek opens a running terminal as a pane instead of a dialog. Devices is a root tab drawn as Agents and
// Spaces are (mobile UX audit 2026-12-13, F3).
import type { Page } from "@playwright/test";
import { agentRow, startIdleShell, startShell } from "./agents.ts";
import { setCoreDoc } from "./core-doc.ts";
import { expect, test } from "./fixtures.ts";
import { LAYOUT_DOC, savedTab } from "./layout-doc.ts";
import { hcOn, machineRow, OFFLINE_TEST_TIMEOUT_MS, reconnect, REDIAL_BOUND_MS, switchTo } from "./machine-switch.ts";

test.use({ serviceWorkers: "block" });

const PHONE = { width: 390, height: 844 };
const framed = (page: Page, kind: string) => page.locator(`section[data-phone-pane][data-pane-kind="${kind}"]`);
const sections = (page: Page) => page.getByRole("navigation", { name: "Sections" });

test("at 390 px the Devices tab is a root drawn as Agents and Spaces: large title, + and Settings, no Back or Close (audit F3)", async ({
  page,
}) => {
  await page.setViewportSize(PHONE);
  await page.goto("/");
  await sections(page).getByRole("button", { name: "Devices" }).click();
  const header = page.locator("header[data-titlebar]").filter({ has: page.getByRole("heading", { name: "Devices" }) });
  await expect(header.getByRole("heading", { name: "Devices", level: 1 })).toBeVisible();
  // A tab of the bar is a root: no Back to another tab and no Close; the bar is how it is left (HIG Tab bars).
  await expect(page.getByRole("button", { name: "Back to Agents" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Close pane" })).toHaveCount(0);
  await expect(header.getByRole("link", { name: /^Settings/ })).toBeVisible();
  await header.getByRole("button", { name: "Add a device" }).click();
  await expect(page.getByRole("menuitem", { name: "Pair a phone" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Add machine" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(sections(page).getByRole("button", { name: "Devices" })).toHaveAttribute("aria-current", "page");

  await sections(page)
    .getByRole("button", { name: /^Agents\b/ })
    .click();
  await expect(sections(page).getByRole("button", { name: /^Agents\b/ })).toHaveAttribute("aria-current", "page");
});

test("at 390 px Sessions opens the layout's Sessions pane in the pane frame, and its Close takes it out", async ({
  page,
}) => {
  setCoreDoc(LAYOUT_DOC, {
    spaces: [
      {
        folder: "/tmp",
        id: "spc-sessions",
        name: "",
        tabs: [
          {
            id: "tb-sessions",
            name: "",
            root: {
              children: [{ content: { mod: "doriterm.sessions" }, id: "p-sessions", type: "block" }],
              id: "tb-sessions",
              type: "row",
            },
          },
        ],
      },
    ],
  });
  await page.setViewportSize(PHONE);
  await page.goto("/?v=sessions");
  const pane = framed(page, "sessions");
  await expect(pane.locator("header").getByRole("heading", { name: "Sessions", level: 1 })).toBeVisible({
    timeout: 15_000,
  });
  await expect(pane.locator("header").getByRole("button", { name: "Back to Agents" })).toBeVisible();
  await expect(pane).toContainText("Nothing to restore");

  await pane.locator("header").getByRole("button", { name: "Close pane" }).click();
  await expect.poll(() => savedTab("tb-sessions")).toBeNull();
  await expect(framed(page, "sessions")).toHaveCount(0);
});

test("at 1440 px Sessions' Peek opens the running terminal as a pane, never a dialog", async ({ page }) => {
  test.setTimeout(OFFLINE_TEST_TIMEOUT_MS);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => {
    const shown: string[] = [];
    const seen = new WeakSet<Element>();
    Object.assign(window, { shownNotices: shown });
    new MutationObserver(() => {
      for (const notice of document.querySelectorAll('[role="region"][aria-label="Notifications"] [role="dialog"]')) {
        if (seen.has(notice)) continue;
        seen.add(notice);
        shown.push(notice.textContent ?? "");
      }
    }).observe(document, { childList: true, subtree: true });
  });
  await page.goto("/");
  await expect(machineRow(page)).toContainText("connected", { timeout: 30_000 });
  // A restart leaves something to restore, so Sessions lists what runs now under it.
  startIdleShell("machine", "peek-stopped");
  await expect(agentRow(page, "peek-stopped", true)).toBeVisible({ timeout: 15_000 });
  switchTo("off");
  reconnect();
  await expect(machineRow(page)).toContainText("connected", { timeout: REDIAL_BOUND_MS });
  const live = startShell("host", "peek-live");
  try {
    await page.getByRole("button", { name: "Command palette" }).click();
    await page.getByRole("combobox").fill("Open Sessions");
    await page.keyboard.press("Enter");
    const sessions = page.locator("section[aria-labelledby='sessions-title']");
    const row = sessions.getByRole("listitem").filter({ hasText: "peek-live" });
    await expect(row).toBeVisible({ timeout: 15_000 });

    const terminal = page.locator('section[data-pane-kind="terminal"]', {
      has: page.locator(`[data-terminal="${live}"]`),
    });
    await expect(terminal).toBeHidden();
    await row.getByRole("button", { name: "Peek" }).click();
    await expect(terminal).toBeVisible({ timeout: 15_000 });
    // A notice is a dialog to a screen reader too, so only dialogs that are none are counted.
    const notices = page.getByRole("region", { name: "Notifications" }).getByRole("dialog");
    await expect.poll(async () => (await page.getByRole("dialog").count()) - (await notices.count())).toBe(0);
    // Every notice so far, one that has faded too (#5173): the machine stopped with the terminal in view, once.
    const shown = await page.evaluate<string[]>("window.shownNotices");
    expect(shown.filter((text) => text !== "The terminal in view ended")).toEqual([]);
    expect(shown.length).toBeLessThanOrEqual(1);
  } finally {
    hcOn("host", ["kill", live]);
  }
});
