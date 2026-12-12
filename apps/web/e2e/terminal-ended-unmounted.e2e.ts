import { writeFileSync } from "node:fs";
import { getCoreDoc } from "./core-doc.ts";
import { removeTerminal, stateOn, waitFor } from "./ended-terminal.ts";
import { expect, openNewTerminal, test } from "./fixtures.ts";
import { MACHINE_NAME } from "./machine.ts";
import { LAYOUT_DOC } from "./layout-doc.ts";
import {
  hcOn,
  machineRow,
  newOn,
  reconnect,
  STATE_BOUND_MS,
  switchTo,
  OFFLINE_BOUND_MS,
  OFFLINE_TEST_TIMEOUT_MS,
} from "./machine-switch.ts";

// The service worker reloads the page once it takes control; only pwa.e2e.ts tests it.
test.use({ serviceWorkers: "block" });

/** The terminal is in the shared layout before the page or the machine carrying its write goes away. */
const savedPane = (terminal: string, on?: string) =>
  expect
    .poll(() => getCoreDoc(LAYOUT_DOC, on))
    .toMatchObject({
      spaces: [{ tabs: [{ root: { children: [{ content: { terminal } }] } }] }],
    });

/**
 * The program is started through hc, not typed: a wait-for line names this test's output path, and typed key by key on a
 * loaded runner it alone took most of a 60 s budget before the test reached what it checks (#1739). Each wait has its
 * own bound; the budget leaves room for a slow runner while a hang still fails here rather than at the default.
 */
const ENDED_TEST_TIMEOUT_MS = 120_000;

// A tab whose terminal's program ended while no view of it was attached goes by itself once the app looks again, as
// herdr-app's reconcile removes it: the tabs mirror the core's terminals (Q, 2026-11-15), so no pane is left saying
// "This session ended" (superseding #164 and #1593 for a program that exited or was killed).

test("a terminal whose program ends while the page is closed loses its tab after a reload, with no ended pane", async ({
  page,
}) => {
  test.setTimeout(ENDED_TEST_TIMEOUT_MS);
  const go = test.info().outputPath("go");
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  const address = (await terminal.getAttribute("data-terminal")) ?? "";
  try {
    const tabs = page.getByRole("tablist", { name: "Tabs" }).getByRole("tab");
    const tabsBefore = await tabs.count();
    hcOn("host", ["send", address, waitFor(go)]);
    await expect(terminal).toContainText("armed-9", { timeout: 15_000 });
    await savedPane(address);

    // The page goes away; its tabs stay saved, and the program ends meanwhile.
    await page.goto("about:blank");
    writeFileSync(go, "");
    await expect.poll(() => stateOn("host", address), { timeout: 15_000 }).toBe("finished");
    await page.goto("/");

    await expect(tabs).toHaveCount(tabsBefore - 1, { timeout: 30_000 });
    await expect
      .poll(() => JSON.stringify(getCoreDoc(LAYOUT_DOC)), { timeout: 15_000 })
      .not.toContain(`"terminal":"${address}"`);
    await expect(page.getByText("This session ended")).toHaveCount(0);
    await expect(page.getByText("This terminal didn't open")).toHaveCount(0);
  } finally {
    removeTerminal("host", address, go);
  }
});

test("a terminal on an added machine whose program ends while the machine is offline loses its tab once it is back", async ({
  page,
}) => {
  test.setTimeout(OFFLINE_TEST_TIMEOUT_MS);
  const go = test.info().outputPath("go");
  await page.goto("/");
  await expect(machineRow(page)).toContainText("connected", { timeout: 20_000 });
  await newOn(page).click({ force: true });
  const focused = page.locator('[data-focused="true"] [data-terminal]');
  await expect(focused).toHaveAttribute("data-terminal", new RegExp(`^${MACHINE_NAME}/t[0-9a-z]+$`), {
    timeout: 15_000,
  });
  const address = (await focused.getAttribute("data-terminal")) ?? "";
  // The machine's own core names it without the machine prefix.
  const local = address.slice(MACHINE_NAME.length + 1);
  try {
    const terminal = page.locator(`[data-terminal="${address}"]`);
    await expect(terminal).toContainText("$", { timeout: 15_000 });
    const tabs = page.getByRole("tablist", { name: "Tabs" }).getByRole("tab");
    const tabsBefore = await tabs.count();
    hcOn("machine", ["send", local, waitFor(go)]);
    await expect(terminal).toContainText("armed-9", { timeout: 15_000 });
    await savedPane(local, MACHINE_NAME);

    // The line to the machine drops; its core and the program keep running, and the bar says the machine is offline
    // while the pane keeps the screen it had (#2033).
    switchTo("drop");
    await expect(page.locator("[data-machine-offline]")).toBeVisible({ timeout: OFFLINE_BOUND_MS });
    writeFileSync(go, "");
    await expect.poll(() => stateOn("machine", local), { timeout: 15_000 }).toBe("finished");
    reconnect();
    await expect(machineRow(page)).toContainText("connected", { timeout: STATE_BOUND_MS });

    // An added machine's absent pane waits two machine.list reads before it is asked about, then goes.
    await expect(tabs).toHaveCount(tabsBefore - 1, { timeout: OFFLINE_BOUND_MS });
    await expect(page.getByText("This session ended")).toHaveCount(0);
  } finally {
    reconnect();
    removeTerminal("machine", local, go);
  }
});
