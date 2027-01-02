import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { lastKeyAnswered, noteAnswers } from "./answered-keys.ts";
import { flips, recordFlips } from "./machine-flips.ts";
import { type MeshHosts, startMeshHosts } from "./mesh-hosts.ts";
import { PRIVATE_RELAY_SKIP } from "./private-relay.ts";

// The mesh's own line (`connect --mesh`, through the hosts' line grants and the real relay code) breaks and comes back:
// the twins of machine-blip, terminal-reconnect-machine and hidden-pane-reattach, which use a line of their own (#2289).
test.skip(process.env["DORIFACE_RELAY_DIR"] === undefined, PRIVATE_RELAY_SKIP);
test.use({ serviceWorkers: "block" });
test.describe.configure({ mode: "serial" });
test.setTimeout(240_000);

let hosts: MeshHosts;
let page: Page;
/** The shell on b that the helper started, on screen. */
let terminal: Locator;
let address = "";

test.beforeAll(async ({ browser }) => {
  test.setTimeout(300_000);
  hosts = await startMeshHosts();
  page = await hosts.pairedPage(browser, async (fresh) => {
    await noteAnswers(fresh);
    await fresh.addInitScript(() => void Reflect.set(window, "__dorifaceAttachLog", []));
  });
  address = (await (await hosts.openOnB(page)).getAttribute("data-terminal")) ?? "";
  terminal = page.locator(`[data-terminal="${address}"]`);
});

test.afterAll(async () => {
  await page?.context().close();
  await hosts?.stop();
});

/** Runs in the shell on b, and is known to have arrived there; the word it prints is not in what is typed. */
const says = async (into: Locator, word: string): Promise<void> => {
  await into.getByRole("textbox").focus();
  await page.keyboard.type(`echo ${word}-$((40+2))`);
  await page.keyboard.press("Enter");
  await expect(into).toContainText(`${word}-42`, { timeout: 30_000 });
  await lastKeyAnswered(page);
};
/**
 * Runs `during` while the shell on b waits for a file, which is written once `during` is over. What the shell prints then
 * comes over the line that was made anew: before that, a key would be typed into the break, and the person told so.
 */
const throughBreak = async (word: string, during: () => Promise<unknown>): Promise<void> => {
  const go = test.info().outputPath("go");
  await terminal.getByRole("textbox").focus();
  await page.keyboard.type(`until [ -e '${go}' ]; do sleep 0.1; done; echo ${word}-$((40+2))`);
  await page.keyboard.press("Enter");
  await lastKeyAnswered(page);
  await during();
  writeFileSync(go, "");
};
/** The line is gone until the page says so and `meanwhile` is over. */
const cutUntilShown = async (meanwhile?: () => Promise<void>): Promise<void> => {
  await hosts.ask("CUT", "CUT");
  const row = page.locator(`[data-machine-header="${hosts.machine}"]`);
  await expect(row).toHaveAttribute("title", `${hosts.machine}, reconnecting`, { timeout: 30_000 });
  await meanwhile?.();
  await hosts.ask("HEAL", "HEALED");
};
const notice = (): Locator => page.locator("[data-held-input]");
/** How often the page has attached to the terminal the tests share. */
const attaches = (): Promise<number> =>
  page.evaluate(
    (which) => (Reflect.get(window, "__dorifaceAttachLog") as unknown[]).filter((each) => each === which).length,
    address,
  );

test("the mesh line breaks and comes back: neither the machine nor its tab flips, and the same terminal goes on", async () => {
  await says(terminal, "before");
  await recordFlips(page, hosts.machine, address);
  await throughBreak("line", () => cutUntilShown());
  await expect(terminal).toContainText("line-42", { timeout: 30_000 });
  await says(terminal, "after");
  await expect(terminal).toContainText("before-42");
  await expect(notice()).toHaveCount(0);
  expect(await flips(page)).toEqual([]);
});

test("the other computer's host stops and starts again: the same terminal goes on, with what it showed", async () => {
  await throughBreak("host", async () => {
    await hosts.ask("STOP", "STOPPED");
    await hosts.ask("START", "STARTED");
  });
  await expect(terminal).toContainText("host-42", { timeout: 30_000 });
  await says(terminal, "restarted");
  await expect(terminal).toContainText("after-42");
  await expect(notice()).toHaveCount(0);
});

/** A new tab with a shell on b, in front of the others. */
const openAnother = async (): Promise<Locator> => {
  const known = await page
    .locator("[data-terminal]")
    .evaluateAll((all) => all.map((each) => each.getAttribute("data-terminal")));
  await page.getByRole("button", { name: "New tab", exact: true }).click();
  await page
    .getByRole("menuitem", { name: /Terminal/ })
    .first()
    .click();
  const focused = page.locator('[data-focused="true"] [data-terminal]');
  await expect
    .poll(async () => known.includes(await focused.getAttribute("data-terminal")), { timeout: 30_000 })
    .toBe(false);
  const opened = (await focused.getAttribute("data-terminal")) ?? "";
  expect(opened.startsWith(`${hosts.machine}/`)).toBe(true);
  const another = page.locator(`[data-terminal="${opened}"]`);
  await expect(another).toContainText("$", { timeout: 30_000 });
  return another;
};
const tabs = (): Locator => page.getByRole("tablist", { name: "Tabs" }).getByRole("tab");

test("a pane out of view as the line breaks: what is printed during the break is there when it is shown, on the attach it had", async () => {
  const [go, printed] = [test.info().outputPath("go"), test.info().outputPath("printed")];
  await terminal.getByRole("textbox").focus();
  await page.keyboard.type(`until [ -e '${go}' ]; do sleep 0.1; done; echo hidden-$((40+2)); touch '${printed}'`);
  await page.keyboard.press("Enter");
  await lastKeyAnswered(page);
  await openAnother();
  await expect(terminal).toBeHidden();
  const before = await attaches();
  await cutUntilShown(async () => {
    writeFileSync(go, "");
    await expect.poll(() => existsSync(printed), { timeout: 15_000 }).toBe(true);
  });
  await tabs().first().click();
  await expect(terminal).toBeVisible();
  await expect(terminal).toContainText("hidden-42", { timeout: 30_000 });
  await says(terminal, "again");
  // a's core attaches to b anew by itself: the page keeps the stream it had.
  expect(await attaches()).toBe(before);
});

test("a program on the other computer that ends while the line is down: its tab closes once the line is back", async () => {
  const [go, pid] = [test.info().outputPath("go"), test.info().outputPath("pid")];
  const before = await tabs().count();
  const another = await openAnother();
  await expect(tabs()).toHaveCount(before + 1);
  await another.getByRole("textbox").focus();
  await page.keyboard.type(`echo $$ > '${pid}'; until [ -e '${go}' ]; do sleep 0.1; done; exit`);
  await page.keyboard.press("Enter");
  await lastKeyAnswered(page);
  const runs = (): boolean => {
    try {
      return process.kill(Number(readFileSync(pid, "utf8")), 0);
    } catch {
      return false;
    }
  };
  await expect.poll(runs, { timeout: 15_000 }).toBe(true);
  await cutUntilShown(async () => {
    writeFileSync(go, "");
    await expect.poll(runs, { timeout: 15_000 }).toBe(false);
  });
  await expect(tabs()).toHaveCount(before, { timeout: 30_000 });
  await expect(another).toHaveCount(0);
  await expect(page.getByText("This terminal didn't open")).toHaveCount(0);
});

test("the first computer's host is gone: a fresh page reaches the same terminal over the other computer's own connection", async () => {
  await hosts.ask("STOP_INVITER", "STOPPED");
  await page.reload();
  // A tab attaches once it is shown, and another one may have been in front.
  await tabs().first().click({ timeout: 60_000 });
  // b is now the page's own computer: its terminals carry no machine's name.
  const direct = page.locator(`[data-terminal="${address.slice(hosts.machine.length + 1)}"]`);
  await expect(direct).toContainText("again-42", { timeout: 60_000 });
  await says(direct, "directly");
});
