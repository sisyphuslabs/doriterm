import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "./fixtures.ts";
import { type FakeRelayHost, startFakeRelayHost } from "./relay-route.ts";
import { type RelayLine, relayLine } from "./relay-line.ts";

// Typed input for a program in front that ended: it does not stay anywhere (#5286).
test.use({ serviceWorkers: "block" });
test.setTimeout(180_000);

const AWAY_MS = 45_000;
/** What is typed; its beginning is looked for. */
const WORD = "vermilion-tapir-58";
const START = WORD.slice(0, 5);

let host: FakeRelayHost | undefined;
let folder = "";
let wire: RelayLine;
test.beforeEach(async () => {
  folder = mkdtempSync(join(tmpdir(), "echo-"));
  host = await startFakeRelayHost({ terminal: true, logFile: join(folder, "host.log") });
  wire = relayLine();
});
test.afterEach(async () => {
  await host?.stop();
  host = undefined;
  rmSync(folder, { recursive: true });
});

for (const how of ["close", "silence"] as const)
  test(`typed input for a program in front that ended while the line was away (${how}) does not stay`, async ({
    page,
  }) => {
    if (host === undefined) throw new Error("no host");
    const said: string[] = [];
    page.on("console", (message) => said.push(message.text()));
    page.on("pageerror", (error) => said.push(String(error)));
    // Typed characters are drawn at once.
    await page.addInitScript(() => localStorage.setItem("doriface.terminal.predict-typing", "always"));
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
    const run = async (command: string): Promise<void> => {
      await page.keyboard.type(command);
      await page.keyboard.press("Enter");
    };
    // A shell with a history file.
    const history = join(folder, "history");
    await run(`PS1='shell> ' HISTFILE=${history} bash --noprofile --norc -i`);
    await expect(terminal).toContainText("shell>");
    await run("echo before");
    // Sums, so that what the program says is told apart from the command that starts it.
    await run("bash -c 'echo asks-$((40+2)); read -s -t 10 x; echo ended-$((40+2))'");
    await expect(terminal).toContainText("asks-42");
    // What the page shows from here on.
    await page.evaluate((start) => {
      const found: string[] = [];
      Reflect.set(globalThis, "__shown", found);
      const look = (): void => {
        const titles = [...document.querySelectorAll("[title], [aria-label]")].map(
          (each) => `${each.getAttribute("title")} ${each.getAttribute("aria-label")}`,
        );
        const shown = [document.body.textContent, ...titles].find((text) => text?.includes(start));
        if (shown !== undefined) found.push(document.querySelector("[data-terminal]")?.textContent ?? "elsewhere");
        setTimeout(look, 50);
      };
      look();
    }, START);
    wire[how]();
    await page.waitForTimeout(3_000);
    await run(WORD);
    await page.waitForTimeout(AWAY_MS - 3_000);
    wire.back();
    await expect(page.locator("[data-connected]")).toBeVisible({ timeout: 30_000 });
    await expect(terminal).toContainText("ended-42", { timeout: 20_000 });
    const notice = page.locator("[data-held-input]");
    await expect.soft(notice).toContainText("Not sent: your last typing", { timeout: 20_000 });
    if ((await notice.count()) > 0) await notice.getByRole("button", { name: "Type on", exact: true }).click();
    await terminal.getByRole("textbox").focus();
    await run("echo after");
    await expect(terminal).toContainText("shell> echo after");
    // Ending normally, the shell writes its history file.
    await run("exit");
    await expect.poll(() => existsSync(history), { timeout: 20_000 }).toBe(true);
    const kept = readFileSync(history, "utf8");
    expect(kept).toContain("echo before");
    expect.soft(kept, "the shell's history").not.toContain(START);
    expect.soft(await terminal.innerText(), "the terminal").not.toContain(START);
    expect
      .soft(await page.evaluate(() => Reflect.get(globalThis, "__shown") as string[]), "the page, at any time")
      .toEqual([]);
    expect.soft(said.join("\n"), "the page's console").not.toContain(START);
    const log = readFileSync(join(folder, "host.log"), "utf8");
    expect(log).not.toBe("");
    expect.soft(log, "the host's log").not.toContain(START);
  });
