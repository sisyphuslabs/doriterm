import { type ChildProcess, spawn } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { errors, expect, type Locator, type Page, test } from "@playwright/test";
import { HOLD_MS } from "../src/terminal/held-input.ts";
import { PRIVATE_RELAY_SKIP } from "./private-relay.ts";
import { routeRelaySockets } from "./relay-route.ts";

// #1489: keys typed into a terminal on another mesh member while that member's line is down. hc drops what is written to
// such a terminal meanwhile and keeps the stream open, so nothing failed as far as the page could tell. The page holds
// the keys, says so on the terminal, and sends them once, in the order typed (#2303), when the machine is connected again; a hold that
// outlasts its limit is dropped and said to be not sent. Two real doriface-hosts behind the private relay under wrangler
// dev (web-mesh-hosts.ts); b's host process is stopped and started again on the same state, so its shell lives on.
test.skip(process.env["DORIFACE_RELAY_DIR"] === undefined, PRIVATE_RELAY_SKIP);
test.use({ serviceWorkers: "block" });
test.describe.configure({ mode: "serial" });
test.setTimeout(240_000);

const HELPER = join(import.meta.dirname, "..", "..", "..", "tests", "relay", "support", "web-mesh-hosts.ts");
let helper: ChildProcess | undefined;
let reader: AsyncIterator<string> | undefined;
let relayUrl = "";
let machine = "";
let page: Page;
let terminal: Locator;

async function nextLine(prefix: string): Promise<string> {
  const next = await reader?.next();
  if (next === undefined || next.done === true) throw new Error(`mesh-hosts ended before a ${prefix.trim()} line`);
  return next.value.startsWith(prefix) ? next.value.slice(prefix.length) : nextLine(prefix);
}

const ANSWERS = { STOP: "STOPPED", BOOT: "BOOTED", START: "STARTED" } as const;
async function ask(line: keyof typeof ANSWERS): Promise<void> {
  helper?.stdin?.write(`${line}\n`);
  await nextLine(ANSWERS[line]);
}

test.beforeAll(async ({ browser }) => {
  test.setTimeout(300_000);
  // Playwright sets FORCE_COLOR for its workers; wrangler would colour the line the helper waits for.
  const { FORCE_COLOR: _colour, ...inherited } = process.env;
  helper = spawn("bun", [HELPER], { stdio: ["pipe", "pipe", "inherit"], env: { ...inherited, NO_COLOR: "1" } });
  if (helper.stdout === null) throw new Error("mesh-hosts has no stdout");
  reader = createInterface({ input: helper.stdout })[Symbol.asyncIterator]();
  ({ relayUrl, machine } = JSON.parse(await nextLine("READY ")) as { relayUrl: string; machine: string });

  page = await (await browser.newContext({ serviceWorkers: "block" })).newPage();
  // Installed before the app loads and left running, so a spec can pause the page's timers while a line is down.
  await page.clock.install();
  await routeRelaySockets(page, relayUrl);
  helper.stdin?.write("PAIR\n");
  await page.goto(`/pair${await nextLine("LINK ")}`);
  await page.getByRole("button", { name: "They match" }).click({ timeout: 30_000 });
  await expect(page.getByText("This device now reaches the host through the relay")).toBeVisible({ timeout: 60_000 });
  await page
    .getByRole("link", { name: "Open terminals" })
    .or(page.getByRole("button", { name: "Open terminals" }))
    .click();
  const row = page
    .getByRole("button", { name: /\bon-b\b/ })
    .filter({ hasText: machine })
    .first();
  await expect(row).toBeVisible({ timeout: 60_000 });
  await row.click();
  terminal = page.locator(`[data-terminal^="${machine}/"]:visible`).first();
  await expect(terminal).toContainText("$", { timeout: 30_000 });
  await terminal.click();
});

test.afterAll(async () => {
  await page?.context().close();
  const running = helper;
  if (running === undefined) return;
  running.kill("SIGTERM");
  await expect.poll(() => running.exitCode ?? running.signalCode, { timeout: 90_000 }).not.toBeNull();
});

/**
 * Starts a raw-mode reader in b's shell that keeps the first `count` bytes it receives in a file and returns that file:
 * raw mode passes Ctrl+C on as a byte, so every key arrives as what the program reads.
 */
async function bytesReader(name: string, count: number): Promise<string> {
  const out = test.info().outputPath(`${name}.bin`);
  writeFileSync(out, "");
  await page.keyboard.type(
    `stty raw -echo; echo ${name}-raw-$((2*3)); head -c ${count} > '${out}'; stty sane; echo ${name}-done-$((6*7))`,
  );
  await page.keyboard.press("Enter");
  // Once the tty is raw, a key typed before head reads waits in the tty for it, so the marker is enough.
  await expect(terminal).toContainText(`${name}-raw-6`, { timeout: 15_000 });
  // The page asks for the last key at most a second behind the question before it. Until that is answered it cannot know
  // that the key arrived, and says so when the machine goes away.
  const typed = await page.evaluate(() => performance.now());
  await page.waitForFunction((since) => performance.now() - since > 3_000, typed);
  return out;
}

const hex = (path: string): string => readFileSync(path).toString("hex");
const notice = () =>
  page.getByRole("status").filter({ hasText: `Reconnecting to ${machine}. Your typing will be sent.` });

/** How far the page's clock was behind the real one before the last pause: by all the time it has stood paused so far. */
let behindMs = 0;
/**
 * Waits until the page's paused clock is as far behind the real one as before the pause. The page knows the host's clock
 * by its own, from a reading before the pause: a page that has gained on the real clock since then sends keys from ahead
 * of the host's time, and the host refuses those (#5286).
 */
const clockCatchesUp = async (): Promise<void> => {
  const stands = await page.evaluate(() => Date.now());
  const timeout = behindMs + PAUSE_LEAD_MS + 2 * HOLD_MS + 5_000;
  await expect.poll(() => Date.now() - behindMs, { timeout }).toBeGreaterThanOrEqual(stands);
};

/** One step of the page's clock: its roster reads a watched machine's line once a second (machine-lines.ts). */
const TICK_MS = 1_000;
/** How far ahead of the page's clock a pause lands. */
const PAUSE_LEAD_MS = 5_000;

/**
 * Stops the page's clock where it is: from here its timers, the drop of held input among them, fire only when a spec runs
 * the clock on. The page still answers its sockets and the keyboard meanwhile, as it does in real time (#2462).
 */
async function pausePageClock(): Promise<void> {
  // pauseAt only moves forward, and the page's clock runs on while this call travels: the lead keeps the stop ahead of it
  // on a loaded runner. Nothing is held yet, so the page's time skipping that lead changes nothing the specs judge.
  const stands = await page.evaluate(() => Date.now());
  behindMs = Math.max(0, Date.now() - stands);
  await page.clock.pauseAt(stands + PAUSE_LEAD_MS);
  await clockCatchesUp();
}

/**
 * With the page's clock paused, runs it on a tick at a time until its roster has read b's line back, which releases the
 * held keys: each tick fires one roster read, which then has real time to answer, however loaded the runner. So the keys
 * wait as long in page time as the reads that see b back take, never as long as b's restart takes on the wall clock: that
 * restart, past HOLD_MS on a loaded runner, dropped them before b was back (#2462). Ticks stop short of HOLD_MS, so a page
 * that never reads b back still drops nothing here, and the spec fails on the keys that never came.
 */
async function tickUntilBack(spent = TICK_MS): Promise<void> {
  if (spent >= HOLD_MS)
    throw new Error(`the page did not read ${machine}'s line back within ${HOLD_MS} ms of its own time`);
  await page.clock.runFor(TICK_MS);
  const back = await notice()
    .waitFor({ state: "detached", timeout: 10_000 })
    .then(
      () => true,
      (error: unknown) => {
        if (error instanceof errors.TimeoutError) return false;
        throw error;
      },
    );
  if (!back) await tickUntilBack(spent + TICK_MS);
}

test("keys typed while the machine's line is down are held, said so, and reach it once, in the order typed (#2303)", async () => {
  const out = await bytesReader("held", 10);
  await page.evaluate(() => Reflect.set(window, "__dorifaceAttachLog", []));
  await ask("STOP");
  // Soft, so a page that never says it still types the keys below and shows where they went.
  await expect.soft(notice()).toBeVisible({ timeout: 15_000 });
  // A restart can take longer than b's host lets a key be old (#5286): it is over before the first key, and from there on
  // only the line is down.
  await ask("BOOT");
  await expect(notice()).toBeVisible();
  await pausePageClock();
  await page.keyboard.press("o");
  await page.keyboard.press("m");
  await page.keyboard.press("o");
  await page.keyboard.insertText("ㅐ");
  await page.keyboard.insertText("한");
  await page.keyboard.press("Control+c");
  await ask("START");
  await tickUntilBack();
  await page.clock.resume();

  // The reader ends once its 10 bytes arrived, so its marker is the delivery itself; the bytes are then read once.
  try {
    await expect(terminal).toContainText("held-done-42", { timeout: 15_000 });
  } catch (error) {
    // Read before teardown; a failed diagnostic must not replace the original assertion failure (#4113).
    const [received, rendered] = await Promise.allSettled([
      Promise.resolve().then(() => hex(out)),
      terminal.evaluateAll((nodes) => nodes.map((node) => node.textContent ?? "").join("\n")),
    ]);
    // head may buffer partial input: this counts bytes in the file, not everything the PTY has consumed.
    console.error("held-input delivery diagnostics", {
      hex: received.status === "fulfilled" ? received.value : String(received.reason),
      byteLength: received.status === "fulfilled" ? received.value.length / 2 : null,
      terminalText:
        rendered.status === "fulfilled" ? rendered.value.replaceAll(out, "<reader-output>") : String(rendered.reason),
    });
    throw error;
  }
  // o m o ㅐ 한, then Ctrl+C, in the order typed, each exactly once: nothing dropped, nothing twice, nothing reordered.
  expect(hex(out)).toBe("6f6d6fe38590ed959c03");
  // A connected machine can still have a viewer on its old line (#4113).
  // Even when the core wins that race, the page must have obtained a fresh viewer.
  const address = await terminal.getAttribute("data-terminal");
  expect(await page.evaluate(() => Reflect.get(window, "__dorifaceAttachLog"))).toEqual([address]);
});

test("keys held past the limit are dropped and said to be not sent, and keys typed after Type on go through", async () => {
  const out = await bytesReader("late", 1);
  await ask("STOP");
  await expect(notice()).toBeVisible({ timeout: 15_000 });
  await pausePageClock();
  await page.keyboard.press("x");
  // The limit passes in page time, at once: the drop is the limit's own, not a race with how long b stays away.
  await page.clock.runFor(HOLD_MS);
  const held = page.locator("[data-held-input]");
  await expect(held).toContainText("Not sent: your last typing", { timeout: 15_000 });
  // The line that says it reconnects no longer promises that typing is sent (#5286).
  await expect(notice()).toHaveCount(0);
  const reconnecting = page.getByRole("status").filter({ hasText: `Reconnecting to ${machine}.` });
  await expect(reconnecting).toBeVisible();
  // y could be the rest of the line x began: it is not sent either, however long after, and the notice stays.
  await page.keyboard.press("y");
  await page.clock.runFor(HOLD_MS);
  await clockCatchesUp();
  await page.clock.resume();
  await ask("START");
  await expect(reconnecting).toHaveCount(0, { timeout: 15_000 });
  await page.keyboard.press("y");
  await held.getByRole("button", { name: "Type on", exact: true }).click();

  // Neither x nor y ever arrives: the first byte the reader gets is the z typed after Type on.
  await page.keyboard.press("z");
  // The reader ends on its first byte, so its marker is the delivery itself; that byte is then read once.
  await expect(terminal).toContainText("late-done-42", { timeout: 15_000 });
  expect(hex(out)).toBe("7a");
});
