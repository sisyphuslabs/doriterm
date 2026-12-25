import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Locator, Page } from "@playwright/test";
import { expect, pressNewTab, test } from "./fixtures.ts";
import { type RelayLine, relayLine } from "./relay-line.ts";
import { type FakeRelayHost, startFakeRelayHost } from "./relay-route.ts";

// What is typed while the connection is away must not run late: a key reaches the terminal within 10 s of being pressed or
// the person is told that it was not sent, and nothing typed behind it goes, Enter included (#5286).
test.use({ serviceWorkers: "block" });
test.setTimeout(120_000);

/** Longer than a typed key may wait, far below the minute the page tries to carry a session on. */
const TOO_LONG_MS = 13_000;

let host: FakeRelayHost | undefined;
let folder = "";
test.beforeEach(async () => {
  folder = mkdtempSync(join(tmpdir(), "late-"));
  host = await startFakeRelayHost({ terminal: true, logFile: join(folder, "host.log") });
});
test.afterEach(async () => {
  await host?.stop();
  host = undefined;
  rmSync(folder, { recursive: true });
});

async function openTerminal(page: Page): Promise<{ readonly terminal: Locator; readonly wire: RelayLine }> {
  if (host === undefined) throw new Error("no host");
  const wire = relayLine();
  await noteAnswers(page);
  await host.route(page, wire.observer);
  await page.goto(await host.pairingLink());
  await page.getByRole("button", { name: "They match" }).click({ timeout: 30_000 });
  await page
    .getByRole("link", { name: "Open terminals" })
    .or(page.getByRole("button", { name: "Open terminals" }))
    .click({ timeout: 30_000 });
  const terminal = page.locator("[data-terminal]").first();
  await expect(terminal).toContainText("$", { timeout: 30_000 });
  await terminal.getByRole("textbox").focus();
  return { terminal, wire };
}
/** Notes the page's keys, its questions to the core (session-input.ts) and their answers, in the order they come. */
const noteAnswers = (page: Page): Promise<unknown> =>
  page.addInitScript(() => {
    const noted: string[] = [];
    Object.assign(window, { notedAnswers: noted });
    window.addEventListener("keydown", () => noted.push("key"), true);
    const [write, read] = [JSON.stringify.bind(JSON), JSON.parse.bind(JSON)];
    JSON.stringify = ((...args: Parameters<typeof write>) => {
      const [message] = args as [{ readonly method?: string; readonly id?: number } | null];
      if (message?.method === "server.status") noted.push(`asked ${message.id}`);
      return write(...args);
    }) as typeof JSON.stringify;
    JSON.parse = ((...args: Parameters<typeof read>) => {
      const message = read(...args) as { readonly id?: number } | null;
      if (typeof message?.id === "number") noted.push(`answered ${message.id}`);
      return message;
    }) as typeof JSON.parse;
  });

/** Every question the page asked behind its last key has its answer. An echo says nothing of that. */
const lastKeyAnswered = (page: Page): Promise<void> =>
  expect
    .poll(
      () =>
        page.evaluate(() => {
          const noted = Reflect.get(window, "notedAnswers") as readonly string[];
          const since = noted.slice(noted.lastIndexOf("key") + 1);
          const asked = since.filter((each) => each.startsWith("asked "));
          return asked.length > 0 && asked.every((each) => since.includes(each.replace("asked", "answered")));
        }),
      { timeout: 15_000 },
    )
    .toBe(true);
/** How many times the page says that input came late, once it has all it can know by and has drawn it. */
async function lateWords(page: Page): Promise<number> {
  await lastKeyAnswered(page);
  await page.evaluate(() => new Promise((drawn) => requestAnimationFrame(() => requestAnimationFrame(drawn))));
  return page.locator("[data-unsent-input]").filter({ hasText: "arrived late" }).count();
}

/**
 * Whether the host judges by its clock how old input is (#5286). Every one released before v0.1.157 has none: here the page
 * asks for the clock by a name that nobody knows, and gets the answer those give.
 */
const HOSTS = ["a host that judges input by its age", "a host without a clock, as before v0.1.157"] as const;
const JUDGES = HOSTS[0];
async function meets(page: Page, which: (typeof HOSTS)[number]): Promise<void> {
  if (which === JUDGES) return;
  await page.addInitScript(() => {
    const write = JSON.stringify.bind(JSON);
    JSON.stringify = ((...args: Parameters<typeof write>) =>
      write(...args)?.replace('"doriface-clock"', '"no-such-clock"')) as typeof JSON.stringify;
  });
}
/** The host says in its log what it refused, and how old that was. */
const refused = (): Promise<void> =>
  expect
    .poll(() => readFileSync(join(folder, "host.log"), "utf8"), { timeout: 15_000 })
    .toMatch(/terminal input refused: 1\d s old/);
const mayBeLate = (page: Page): Promise<void> =>
  expect(page.locator("[data-unsent-input]")).toContainText("Typed input may have arrived late", { timeout: 30_000 });

const run = async (page: Page, command: string): Promise<void> => {
  await page.keyboard.type(command);
  await page.keyboard.press("Enter");
};
const notice = (page: Page): Locator => page.locator("[data-held-input]");
const connected = (page: Page): Locator => page.locator("[data-connected]");
/** Once the person says "Type on" a command runs: the terminal is in use again, so what had not run by then never will. */
async function works(page: Page): Promise<void> {
  const file = join(folder, "works");
  await notice(page).getByRole("button", { name: "Type on", exact: true }).click();
  // Clears what may stand at the prompt. Ctrl+C would end this fixture's shell.
  await page.keyboard.press("Control+u");
  await run(page, `touch ${file}`);
  await expect.poll(() => existsSync(file), { timeout: 15_000 }).toBe(true);
}

for (const how of ["close", "silence"] as const)
  test(`a command and its Enter typed as the line goes away (${how}) do not run when it is back, and the person is told`, async ({
    page,
  }) => {
    const { terminal, wire } = await openTerminal(page);
    const file = join(folder, "late");
    wire[how]();
    await run(page, `touch ${file}`);
    // The time away is what is tested.
    await page.waitForTimeout(TOO_LONG_MS);
    wire.back();
    await expect(notice(page)).toContainText("Not sent: your last typing", { timeout: 20_000 });
    await expect(connected(page)).toBeVisible({ timeout: 20_000 });
    await works(page);
    expect(existsSync(file)).toBe(false);
    await expect(terminal).not.toContainText(file);
  });

test("a program in front that ended while the line was away: the line typed for it does not run in its shell", async ({
  page,
}) => {
  const { wire } = await openTerminal(page);
  const file = join(folder, "late");
  await run(page, "read -t 6 answer");
  wire.close();
  await run(page, `touch ${file}`);
  await page.waitForTimeout(TOO_LONG_MS);
  wire.back();
  await expect(notice(page)).toBeVisible({ timeout: 20_000 });
  await expect(connected(page)).toBeVisible({ timeout: 20_000 });
  await works(page);
  expect(existsSync(file)).toBe(false);
});

test("half a command that had arrived is not run by an Enter typed after the break", async ({ page }) => {
  const { terminal, wire } = await openTerminal(page);
  const file = join(folder, "late");
  await page.keyboard.type(`touch ${file}`);
  await expect(terminal).toContainText(file);
  wire.close();
  await page.keyboard.type("-and-more");
  await page.waitForTimeout(TOO_LONG_MS);
  wire.back();
  await expect(connected(page)).toBeVisible({ timeout: 20_000 });
  await page.keyboard.press("Enter");
  await page.waitForTimeout(3_000);
  await page.keyboard.press("Enter");
  await works(page);
  expect([existsSync(file), existsSync(`${file}-and-more`)]).toEqual([false, false]);
});

test("a break of three seconds: what was typed meanwhile arrives once, in order, and nothing is said", async ({
  page,
}) => {
  const { wire } = await openTerminal(page);
  const file = join(folder, "soon");
  wire.close();
  await run(page, `echo once >> ${file}`);
  await page.waitForTimeout(3_000);
  wire.back();
  await expect.poll(() => existsSync(file), { timeout: 15_000 }).toBe(true);
  await expect(connected(page)).toBeVisible();
  expect(readFileSync(file, "utf8")).toBe("once\n");
  await expect(notice(page)).toHaveCount(0);
});

const PASTED = "0123456789abcdef".repeat(3_750);
/** Pastes into a terminal whose program takes exactly that much into `file`, as the line goes silent. */
async function pasteIntoSilence(page: Page, wire: RelayLine, file: string): Promise<void> {
  const terminal = page.locator("[data-terminal]:visible").last();
  await expect(terminal).toContainText("$", { timeout: 20_000 });
  await terminal.getByRole("textbox").focus();
  await run(page, `stty raw -echo; echo ready-$((40+2)); head -c ${PASTED.length} > ${file}; stty sane`);
  await expect(terminal).toContainText("ready-42");
  wire.silence();
  await terminal.getByRole("textbox").evaluate((field, pasted) => {
    const clipboard = new DataTransfer();
    clipboard.setData("text/plain", pasted);
    field.dispatchEvent(new ClipboardEvent("paste", { clipboardData: clipboard, bubbles: true, cancelable: true }));
  }, PASTED);
}
async function arrivedWhole(file: string): Promise<void> {
  await expect
    .poll(() => (existsSync(file) ? readFileSync(file, "utf8").length : 0), { timeout: 20_000 })
    .toBe(PASTED.length);
  expect(readFileSync(file, "utf8") === PASTED).toBe(true);
}

test("a paste in a line that went silent still arrives whole, and nothing is said", async ({ page }) => {
  const { wire } = await openTerminal(page);
  const file = join(folder, "pasted");
  await pasteIntoSilence(page, wire, file);
  await page.waitForTimeout(TOO_LONG_MS);
  wire.back();
  await arrivedWhole(file);
  await expect(connected(page)).toBeVisible({ timeout: 20_000 });
  await expect(notice(page)).toHaveCount(0);
});

test("a command typed too long ago in one terminal does not cut off the paste under way in another", async ({
  page,
}) => {
  const { wire } = await openTerminal(page);
  const [pasted, late] = [join(folder, "pasted"), join(folder, "late")];
  await pressNewTab(page.getByRole("button", { name: "New tab", exact: true }));
  const tabs = page.getByRole("tablist").first().getByRole("tab");
  await expect(tabs).toHaveCount(2);
  await pasteIntoSilence(page, wire, pasted);
  await tabs.first().click();
  await page.locator("[data-terminal]:visible").first().getByRole("textbox").focus();
  await run(page, `touch ${late}`);
  await page.waitForTimeout(TOO_LONG_MS);
  wire.back();
  await arrivedWhole(pasted);
  const shown = notice(page).filter({ visible: true });
  await expect(shown).toContainText("Not sent: your last typing");
  await works(page);
  expect(existsSync(late)).toBe(false);
  // The other terminal lost nothing. Its session ended before the core had answered, so nobody can know that there (#5183).
  await tabs.nth(1).click();
  await expect(shown).toContainText("Typed input may not have arrived");
});

for (const which of HOSTS)
  test(`a line that stalls and goes on by itself delivers late, to ${which}: the person is told`, async ({ page }) => {
    await meets(page, which);
    const { wire } = await openTerminal(page);
    const file = join(folder, "stalled");
    wire.pause();
    await run(page, `touch ${file}`);
    await page.waitForTimeout(TOO_LONG_MS);
    wire.goOn();
    if (which !== JUDGES) {
      await expect.poll(() => existsSync(file), { timeout: 15_000 }).toBe(true);
      return mayBeLate(page);
    }
    await expect(notice(page)).toContainText("Not sent: your last typing", { timeout: 15_000 });
    await refused();
    expect(await lateWords(page)).toBe(0);
    await works(page);
    expect(existsSync(file)).toBe(false);
  });

test("a browser that holds the page's timers back makes no key late, on a line that works", async ({ page }) => {
  const { terminal } = await openTerminal(page);
  await page.evaluate((heldMs) => {
    const setTimer = window.setTimeout.bind(window);
    window.setTimeout = ((task: () => void, ms = 0) =>
      setTimer(task, ms < 1_500 ? ms + heldMs : ms)) as typeof window.setTimeout;
  }, 12_000);
  await run(page, "echo sound-$((40+2))");
  await expect(terminal).toContainText("sound-42", { timeout: 15_000 });
  // Past the held timer, the question it sends and the answer to that.
  await page.waitForTimeout(14_000);
  await expect(page.locator("[data-unsent-input]")).toHaveCount(0);
  await expect(notice(page)).toHaveCount(0);
});

for (const which of HOSTS)
  test(`a key on a silent line is told, by ${which}, also in a browser that holds the page's timers back`, async ({
    page,
  }) => {
    await meets(page, which);
    const { terminal, wire } = await openTerminal(page);
    await page.evaluate((heldMs) => {
      const setTimer = window.setTimeout.bind(window);
      window.setTimeout = ((task: () => void, ms = 0) =>
        setTimer(task, ms < 1_500 ? ms + heldMs : ms)) as typeof window.setTimeout;
    }, 15_000);
    const file = join(folder, "silent");
    await page.keyboard.type(`touch ${file}`);
    await expect(terminal).toContainText(file);
    // Not a word yet for what was typed on a line that works.
    await expect(page.locator("[data-unsent-input]")).toHaveCount(0);
    await lastKeyAnswered(page);
    wire.pause();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
    await page.waitForTimeout(TOO_LONG_MS);
    wire.goOn();
    if (which !== JUDGES) {
      await expect.poll(() => existsSync(file), { timeout: 15_000 }).toBe(true);
      return mayBeLate(page);
    }
    await expect(notice(page)).toContainText("Not sent: your last typing", { timeout: 30_000 });
    await refused();
    await works(page);
    expect(existsSync(file)).toBe(false);
  });

for (const which of HOSTS)
  test(`an Enter behind a paste is told when the line stood still, by ${which}, however much is on its way`, async ({
    page,
  }) => {
    await meets(page, which);
    const { terminal, wire } = await openTerminal(page);
    const file = join(folder, "stood");
    await run(page, `stty raw -echo; echo ready-$((40+2)); head -c ${PASTED.length + 1} > ${file}; stty sane`);
    await expect(terminal).toContainText("ready-42");
    await lastKeyAnswered(page);
    wire.pause();
    await terminal.getByRole("textbox").evaluate((field, pasted) => {
      const clipboard = new DataTransfer();
      clipboard.setData("text/plain", pasted);
      field.dispatchEvent(new ClipboardEvent("paste", { clipboardData: clipboard, bubbles: true, cancelable: true }));
    }, PASTED);
    await page.keyboard.press("Enter");
    await page.waitForTimeout(TOO_LONG_MS);
    wire.goOn();
    const got = (): number => (existsSync(file) ? readFileSync(file).length : 0);
    if (which !== JUDGES) {
      await expect.poll(got, { timeout: 20_000 }).toBe(PASTED.length + 1);
      return mayBeLate(page);
    }
    // The paste may come late, the Enter may not run (#5183).
    await expect(notice(page)).toContainText("Not sent: your last typing", { timeout: 20_000 });
    await refused();
    // One word for it: the core's late answer adds no other.
    expect(await lateWords(page)).toBe(0);
    // The reader writes its last bytes with the one it still waits for: the first key after "Type on", not the Enter.
    await notice(page).getByRole("button", { name: "Type on", exact: true }).click();
    await page.keyboard.press("x");
    await expect.poll(got, { timeout: 20_000 }).toBe(PASTED.length + 1);
    expect(readFileSync(file, "utf8")).toBe(`${PASTED}x`);
  });

test("a command that ran at once, its answer still out as the line stalls: it is not called late", async ({ page }) => {
  const { terminal, wire } = await openTerminal(page);
  const [ran, late] = [join(folder, "ran"), join(folder, "late")];
  await page.keyboard.type(`touch ${ran}`);
  await expect(terminal).toContainText(ran);
  await lastKeyAnswered(page);
  wire.pauseAnswers();
  await page.keyboard.press("Enter");
  await expect.poll(() => existsSync(ran), { timeout: 15_000 }).toBe(true);
  wire.pause();
  await run(page, `touch ${late}`);
  await page.waitForTimeout(TOO_LONG_MS);
  wire.goOn();
  await expect(notice(page)).toContainText("Not sent: your last typing", { timeout: 20_000 });
  await refused();
  expect(existsSync(late)).toBe(false);
  const words = await lateWords(page);
  // Only from here on: a setup that breaks above is a failure like any other.
  test.fail(
    true,
    "A known flaw of the page's own judging (#5373): it cannot tell this key from one that came late. The cure is planned for v0.1.158 (#5382).",
  );
  expect(words).toBe(0);
});
