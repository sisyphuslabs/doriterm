// Another device can close the terminal somebody is typing in, or its program can crash. The next one comes into view, but the keys that were meant
// for the one that is gone must not run there (#5151): it gets the keyboard once the person clicks it or stops for a moment.
import type { Page } from "@playwright/test";
import { startShell } from "./agents.ts";
import { expect, pressNewTab, test } from "./fixtures.ts";
import { routeHcSocket } from "./hc-socket.ts";
import { clearLayouts, paneOf, type SeedSpace, seedLayout, seedSpaces } from "./layout-doc.ts";
import { DEMO_MACHINE, MACHINE_ENV, MACHINE_NAME, viaCommand } from "./machine.ts";
import { hcOn, machineRow, machineState, STATE_BOUND_MS } from "./machine-switch.ts";
import { endOwnTerminals } from "./own-terminals.ts";
import { readSavedEnv } from "./saved-env.ts";
import { rows } from "./sidebar-measure.ts";
import { tabs } from "./tab-strip.ts";

endOwnTerminals();
test.use({ serviceWorkers: "block" });

const notice = (page: Page) => page.getByRole("region", { name: "Notifications" });
const input = (page: Page, address: string) => paneOf(page, address).getByRole("textbox");
const seed = (seeded: SeedSpace["tabs"]): void =>
  seedSpaces([{ id: "spc-web", name: "website", folder: "/tmp", tabs: seeded }]);

interface Typing {
  /** The terminal the person types in, and the one that comes into view when it goes. */
  readonly here: string;
  readonly next: string;
  readonly nextTab: SeedSpace["tabs"][number];
}

/** One shell in view with the keyboard and `ab` typed at its prompt; another in the next tab, or beside it (`split`). */
async function typing(page: Page, split = false): Promise<Typing> {
  const [here, next] = [startShell("host", "typed-in"), startShell("host", "next-to-it")];
  const nextTab = { id: "tb-next", name: "", terminal: next };
  const tab = { id: "tb-here", name: "", terminal: here };
  seed(split ? [{ ...tab, beside: [next] }] : [tab, nextTab]);
  await page.goto("/");
  await tabs(page).first().click();
  await expect(paneOf(page, here)).toContainText("$", { timeout: 15_000 });
  await input(page, here).focus();
  await page.keyboard.type("ab");
  await expect(paneOf(page, here)).toContainText("$ ab");
  return { here, next, nextTab };
}

/** Closes it as another device's Close does. */
const endIt = ({ here }: Typing): void => {
  hcOn("host", ["kill", here]);
  hcOn("host", ["rm", here]);
};
/** Ends its program as an out-of-memory kill does. */
const killIt = ({ here }: Typing): void => {
  const { pid } = JSON.parse(hcOn("host", ["get", here])) as { readonly pid: number };
  process.kill(pid, "SIGKILL");
};
const ENDED = "The terminal in view ended";
const CLOSED = "The terminal in view was closed elsewhere";
const KILLED = "killed by signal 9";
const ways: readonly (readonly [string, boolean, (at: Typing) => void, string])[] = [
  ["another device closes the terminal", false, endIt, ENDED],
  ["another device closes the pane", true, endIt, ENDED],
  ["its program is killed", false, killIt, KILLED],
  ["the tab is taken out of the layout", false, ({ nextTab }) => seed([nextTab]), CLOSED],
  ["the pane is taken out of the layout", true, ({ nextTab }) => seed([{ ...nextTab, id: "tb-here" }]), CLOSED],
];

for (const [way, split, close, said] of ways) {
  test(`keys typed as ${way} are not sent to the next terminal, and the person is told`, async ({ page }) => {
    const at = await typing(page, split);
    close(at);
    // Typed on without a pause, whenever the terminal goes: a key before that is its own, one after it is not sent.
    // A killed program's reason is in the workspace's ended line, the other ways say it in the short notice.
    const typeOn = async (): Promise<string> => {
      await page.keyboard.press("c");
      const lines = await page.locator("[data-ended-notice]").allTextContents();
      return `${lines.join(" ")} ${(await notice(page).textContent()) ?? ""}`;
    };
    await expect.poll(typeOn, { intervals: [50], timeout: 15_000 }).toContain(said);
    await page.keyboard.press("d");
    await expect(paneOf(page, at.here)).toBeHidden();
    await expect(notice(page)).toContainText("What you typed was not sent");
    // The person has stopped: the terminal in view has the keyboard now, and what they typed before is not in it.
    await expect(input(page, at.next)).toBeFocused();
    await page.keyboard.type("ef");
    await expect(paneOf(page, at.next)).toContainText("$ ef");
  });
}

test("a click gives the next terminal the keyboard at once", async ({ page }) => {
  const at = await typing(page);
  endIt(at);
  await expect(notice(page)).toContainText(ENDED);
  await paneOf(page, at.next).click();
  await page.keyboard.type("ef");
  await expect(paneOf(page, at.next)).toContainText("$ ef");
  await expect(notice(page)).not.toContainText("was not sent");
});

test("the keys go neither to the next terminal nor to a new one that was starting meanwhile", async ({ page }) => {
  const link = await routeHcSocket(page);
  const at = await typing(page);
  const answer = link.holdFromHost('"result":{"address"');
  await pressNewTab(page.getByRole("button", { name: "New tab", exact: true }));
  await expect(page.locator("[data-type-ahead]")).toBeFocused();
  // The person goes back to the terminal they were in and types on there; then another device closes it.
  await paneOf(page, at.here).click();
  await page.keyboard.type("cd");
  await expect(paneOf(page, at.here)).toContainText("$ abcd");
  endIt(at);
  const typeOn = async (): Promise<string> => {
    await page.keyboard.press("c");
    return (await notice(page).textContent()) ?? "";
  };
  await expect.poll(typeOn, { intervals: [50], timeout: 15_000 }).toContain(ENDED);
  // The new one answers while the person still types: it opens behind and is not given what they type either.
  answer();
  const countWhileTyping = async (): Promise<number> => {
    await page.keyboard.press("c");
    return tabs(page).count();
  };
  await expect.poll(countWhileTyping, { intervals: [50], timeout: 15_000 }).toBe(2);
  await page.keyboard.press("d");
  await expect(notice(page)).toContainText("What you typed was not sent");
  await expect(input(page, at.next)).toBeFocused();
  await page.keyboard.type("ef");
  await expect(paneOf(page, at.next)).toContainText("$ ef");
  await tabs(page).last().click();
  await page.keyboard.type("gh");
  await expect(page.locator("[data-terminal]").filter({ hasText: "$ gh" })).toBeVisible();
});

test("a program that ends by itself hands the keyboard on at once, and nothing is said", async ({ page }) => {
  const at = await typing(page);
  await page.keyboard.press("Control+u");
  await page.keyboard.type("exit");
  await page.keyboard.press("Enter");
  await expect(input(page, at.next)).toBeFocused({ timeout: 15_000 });
  await page.keyboard.type("ef");
  await expect(paneOf(page, at.next)).toContainText("$ ef");
  await expect(notice(page)).not.toContainText("The terminal in view");
  await expect(page.locator("[data-ended-notice]")).toHaveCount(0);
});

test.describe("the device of the terminal leaves the workspace", () => {
  const there: string[] = [];
  test.afterEach(() => {
    // Added back as the e2e host first did, so the next spec finds it.
    if (machineState() === undefined) {
      const via = viaCommand(readSavedEnv(MACHINE_ENV).env, DEMO_MACHINE);
      hcOn("host", ["machine", "add", "--via", via, "--name", MACHINE_NAME]);
    }
    clearLayouts();
    for (const address of there.splice(0)) hcOn("machine", ["kill", address]);
  });

  /** The keyboard is in the device's terminal, with `ab` typed there; another terminal waits on this machine. */
  async function typingThere(page: Page): Promise<string> {
    const [next, local] = [startShell("host", "next-to-it"), startShell("machine", "typed-in")];
    there.push(local);
    seed([{ id: "tb-next", name: "", terminal: next }]);
    seedLayout([{ id: "tb-here", root: [{ pane: "p-here", terminal: local }] }], "/tmp", MACHINE_NAME);
    await page.goto("/");
    await expect(machineRow(page)).toContainText("connected", { timeout: STATE_BOUND_MS });
    const device = page
      .getByRole("region", { name: "Spaces" })
      .getByRole("region", { name: MACHINE_NAME, exact: true });
    await rows(device).filter({ hasText: "tmp" }).click();
    const here = `${MACHINE_NAME}/${local}`;
    await expect(paneOf(page, here)).toContainText("$", { timeout: 15_000 });
    await input(page, here).focus();
    await page.keyboard.type("ab");
    await expect(paneOf(page, here)).toContainText("$ ab");
    return next;
  }

  test("keys typed as it leaves are not sent to the next terminal, and the person is told", async ({ page }) => {
    const next = await typingThere(page);
    hcOn("host", ["machine", "rm", MACHINE_NAME]);
    const typeOn = async (): Promise<boolean> => {
      await page.keyboard.press("c");
      return paneOf(page, next).isVisible();
    };
    await expect.poll(typeOn, { intervals: [50], timeout: STATE_BOUND_MS }).toBe(true);
    await page.keyboard.press("d");
    await expect(notice(page)).toContainText("The device of the terminal in view left this workspace");
    await expect(notice(page)).toContainText("What you typed was not sent");
    await expect(input(page, next)).toBeFocused();
    await page.keyboard.type("ef");
    await expect(paneOf(page, next)).toContainText("$ ef");
  });

  test("removed on this screen, it hands the keyboard on at once, and nothing is said", async ({ page }) => {
    const next = await typingThere(page);
    await page.locator("[data-machine-row]", { has: machineRow(page) }).click({ button: "right" });
    await page.getByRole("menuitem", { name: `Remove ${MACHINE_NAME}…` }).click();
    const dialog = page.getByRole("dialog", { name: `Remove ${MACHINE_NAME}?` });
    await dialog.getByRole("button", { name: "Remove", exact: true }).click();
    await expect(input(page, next)).toBeFocused();
    await page.keyboard.type("ef");
    await expect(paneOf(page, next)).toContainText("$ ef");
    await expect(notice(page)).not.toContainText("The device of the terminal in view");
  });
});
