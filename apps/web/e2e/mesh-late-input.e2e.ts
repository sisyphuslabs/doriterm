import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { lastKeyAnswered, lastKeyAsked, loseAnswers, noteAnswers } from "./answered-keys.ts";
import { PRIVATE_RELAY_SKIP } from "./private-relay.ts";
import { routeRelaySockets } from "./relay-route.ts";

// #5286: only the line between the two computers goes silent, while the page's own line is well and its computer says
// "connected". Two real doriface-hosts behind the private relay (web-mesh-hosts.ts); the terminal is on the second.
test.skip(process.env["DORIFACE_RELAY_DIR"] === undefined, PRIVATE_RELAY_SKIP);
test.use({ serviceWorkers: "block" });
test.describe.configure({ mode: "serial" });
test.setTimeout(150_000);

const HELPER = join(import.meta.dirname, "..", "..", "..", "tests", "relay", "support", "web-mesh-hosts.ts");
let folder = "";
let helper: ChildProcess | undefined;
let reader: AsyncIterator<string> | undefined;
let page: Page;
let terminal: Locator;

async function nextLine(prefix: string): Promise<string> {
  const next = await reader?.next();
  if (next === undefined || next.done === true) throw new Error(`mesh-hosts ended before a ${prefix.trim()} line`);
  return next.value.startsWith(prefix) ? next.value.slice(prefix.length) : nextLine(prefix);
}
async function ask(line: "PAUSE" | "GOON"): Promise<void> {
  helper?.stdin?.write(`${line}\n`);
  await nextLine(line === "PAUSE" ? "PAUSED" : "GOING");
}

test.beforeAll(async ({ browser }) => {
  test.setTimeout(300_000);
  folder = mkdtempSync(join(tmpdir(), "mesh-late-"));
  const { FORCE_COLOR: _colour, ...inherited } = process.env;
  helper = spawn("bun", [HELPER], { stdio: ["pipe", "pipe", "inherit"], env: { ...inherited, NO_COLOR: "1" } });
  if (helper.stdout === null) throw new Error("mesh-hosts has no stdout");
  reader = createInterface({ input: helper.stdout })[Symbol.asyncIterator]();
  const { relayUrl, machine } = JSON.parse(await nextLine("READY ")) as { relayUrl: string; machine: string };
  page = await (await browser.newContext({ serviceWorkers: "block" })).newPage();
  await noteAnswers(page);
  await routeRelaySockets(page, relayUrl);
  helper.stdin?.write("PAIR\n");
  await page.goto(`/pair${await nextLine("LINK ")}`);
  await page.getByRole("button", { name: "They match" }).click({ timeout: 30_000 });
  await page
    .getByRole("link", { name: "Open terminals" })
    .or(page.getByRole("button", { name: "Open terminals" }))
    .click({ timeout: 60_000 });
  const row = page
    .getByRole("button", { name: /\bon-b\b/ })
    .filter({ hasText: machine })
    .first();
  await row.click({ timeout: 60_000 });
  terminal = page.locator(`[data-terminal^="${machine}/"]:visible`).first();
  await expect(terminal).toContainText("$", { timeout: 30_000 });
  await terminal.click();
});

test.afterAll(async () => {
  await page?.context().close();
  const running = helper;
  if (running !== undefined) {
    running.kill("SIGTERM");
    await expect.poll(() => running.exitCode ?? running.signalCode, { timeout: 90_000 }).not.toBeNull();
  }
  rmSync(folder, { recursive: true, force: true });
});

const notice = (): Locator => page.locator("[data-held-input]");
const ran = (): string[] => {
  const file = join(folder, "ran");
  return existsSync(file) ? readFileSync(file, "utf8").trim().split("\n") : [];
};
const type = async (word: string): Promise<void> => {
  await page.keyboard.type(`echo ${word} >> ${folder}/ran`);
  await page.keyboard.press("Enter");
};
/** The page's own clock, which nothing here stops: the silence is as long as the page has seen it. */
const silence = async (seconds: number): Promise<void> => {
  const since = await page.evaluate(() => performance.now());
  await page.waitForFunction(([from, ms]) => performance.now() - from >= ms, [since, seconds * 1000] as const, {
    timeout: (seconds + 10) * 1000,
  });
};

test("a silence of 5 s: what was typed runs once, and nothing is held", async () => {
  await type("before");
  await expect.poll(ran, { timeout: 15_000 }).toEqual(["before"]);
  await ask("PAUSE");
  await type("short");
  await silence(5);
  await ask("GOON");
  await expect.poll(ran, { timeout: 15_000 }).toEqual(["before", "short"]);
  await expect(notice()).toHaveCount(0);
});

for (const [seconds, what] of [
  [20, "the old line comes back"],
  [63, "the first computer has opened a new line meanwhile, and the old one comes back too"],
] as const) {
  test(`a silence of ${seconds} s, ${what}: it never runs, the person is told, and types on`, async () => {
    await type(`ready-${seconds}`);
    await expect.poll(ran, { timeout: 15_000 }).toContain(`ready-${seconds}`);
    await lastKeyAnswered(page);
    await ask("PAUSE");
    await type(`late-${seconds}`);
    await expect(notice()).toBeVisible({ timeout: 15_000 });
    await type("while-held");
    await silence(seconds - 12);
    await ask("GOON");
    // The terminal works again once the page has attached anew; until then the answer below waits for it.
    await notice().getByRole("button", { name: "Type on", exact: true }).click();
    await page.keyboard.press("Control+u");
    await type(`after-${seconds}`);
    await expect.poll(ran, { timeout: 45_000 }).toContain(`after-${seconds}`);
    expect(ran().filter((word) => /late|held/u.test(word))).toEqual([]);
  });
}

test("the line stands still a moment after the terminal's last output: what is typed never runs, and the person is told", async () => {
  // The word the command prints is not in what is typed, so it stands in the terminal only once the output is there.
  await page.keyboard.type(`echo last-$((40+2)) | tee -a ${folder}/ra`);
  await lastKeyAnswered(page);
  // A line that stops in those few ms has taken the question, not its answer, and let the last output through. The
  // question is the last letter's: one behind an earlier letter would not be followed by another.
  await loseAnswers(page, true);
  await page.keyboard.press("n");
  await lastKeyAsked(page);
  await page.keyboard.press("Enter");
  await expect(terminal).toContainText("last-42", { timeout: 15_000 });
  await ask("PAUSE");
  await type("behind");
  const typedAt = await page.evaluate(() => performance.now());
  // The output is younger than the question, and must not put the notice off for another 10 s (#5286).
  await expect(notice()).toBeVisible({ timeout: 15_000 });
  // What is less than 10 s old when the line goes on is in time, and runs.
  await page.waitForFunction((from) => performance.now() - from > 11_000, typedAt, { timeout: 15_000 });
  await loseAnswers(page, false);
  await ask("GOON");
  await notice().getByRole("button", { name: "Type on", exact: true }).click();
  await page.keyboard.press("Control+u");
  await type("again");
  await expect.poll(ran, { timeout: 45_000 }).toContain("again");
  expect(ran()).not.toContain("behind");
});
